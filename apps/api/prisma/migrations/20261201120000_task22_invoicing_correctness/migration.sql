-- Task 22: invoicing correctness (D1/D2/D5/D6)
-- Single migration covering:
--   * company_profile singleton + seed placeholder
--   * invoice_lines.vat_basis + CHECK (+ QA backfill for existing 0% lines)
--   * Drop one-credit-note-per-invoice partial UNIQUE
--   * Cumulative credit-note guard (23P07 → CREDIT_NOTE_EXCEEDS_ORIGINAL)
--   * AFTER INSERT credit-note cancels original ONLY on full-amount credit
--   * Immutability allow-list: ISSUED→CANCELLED_BY_CREDIT_NOTE only when a
--     referencing CREDIT_NOTE has gross_amount = original.gross_amount
--
-- vat_basis CHECK (design note vs strict Task 22 wording):
--   Non-zero rates MUST have vat_basis IS NULL.
--   Zero rates MAY have NULL vat_basis (drafts) OR a trimmed basis ≥ 3 chars.
--   REQUIRED-at-issue is enforced in the API (409 VAT_BASIS_REQUIRED). A
--   strict "0% ⇒ NOT NULL" CHECK would block the D6 reproduction step
--   "create a draft with vat_rate=0 and no vat_basis, then issue → 409".
-- QA-data accommodation: existing 0% lines with NULL vat_basis are still
-- backfilled so issued historical rows print a basis on PDF.

-- ---------------------------------------------------------------------------
-- company_profile (singleton)
-- ---------------------------------------------------------------------------

-- Bootstrap actor for the migration seed only (inactive; unusable password).
-- Fresh migrate deploy (e.g. Testcontainers) has no users yet; updated_by is NOT NULL.
INSERT INTO "users" (
  "id",
  "email",
  "name",
  "role",
  "password_hash",
  "is_active",
  "must_change_password",
  "failed_login_count",
  "password_changed_at",
  "created_at",
  "updated_at"
) VALUES (
  '00000000-0000-7000-8000-0000000000c1',
  'system-company-profile@local',
  'System (company profile seed)',
  'ADMIN',
  '!',
  false,
  true,
  0,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
) ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "company_profile" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "legal_name" TEXT NOT NULL,
  "eik" TEXT NOT NULL,
  "vat_number" TEXT,
  "registered_address" TEXT NOT NULL,
  "mol" TEXT NOT NULL,
  "iban" TEXT NOT NULL,
  "bank_name" TEXT NOT NULL,
  "logo_file_id" UUID,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_by" UUID NOT NULL,
  CONSTRAINT "company_profile_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "company_profile_id_default_chk" CHECK ("id" = 'default'),
  CONSTRAINT "company_profile_legal_name_chk" CHECK (length(trim("legal_name")) >= 2),
  CONSTRAINT "company_profile_logo_file_id_fkey"
    FOREIGN KEY ("logo_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "company_profile_updated_by_fkey"
    FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "company_profile" (
  "id",
  "legal_name",
  "eik",
  "vat_number",
  "registered_address",
  "mol",
  "iban",
  "bank_name",
  "logo_file_id",
  "updated_at",
  "updated_by"
) VALUES (
  'default',
  'Настройте фирмените данни',
  '000000000',
  NULL,
  'Настройте адреса в Настройки → Фирма',
  'Настройте представителя',
  'Настройте IBAN',
  'Настройте банката',
  NULL,
  CURRENT_TIMESTAMP,
  '00000000-0000-7000-8000-0000000000c1'
) ON CONFLICT ("id") DO NOTHING;

-- audit_attach is idempotent enough via dropping/recreating trg_audit_*; safe to re-call.
SELECT audit_attach('company_profile', ARRAY[]::text[], ARRAY[]::text[]);

-- ---------------------------------------------------------------------------
-- invoice_lines.vat_basis
-- ---------------------------------------------------------------------------

ALTER TABLE "invoice_lines" ADD COLUMN IF NOT EXISTS "vat_basis" TEXT;

-- Backfill existing 0% lines (QA data) before CHECK.
-- Must suspend line immutability: UPDATE on lines of ISSUED parents would
-- raise 23P02 via trg_invoice_lines_reject_issued_mutation.
DROP TRIGGER IF EXISTS trg_invoice_lines_reject_issued_mutation ON invoice_lines;

UPDATE "invoice_lines"
SET "vat_basis" = 'чл. 113, ал. 9 ЗДДС (освободена доставка)'
WHERE "vat_rate" = 0 AND "vat_basis" IS NULL;

ALTER TABLE "invoice_lines" DROP CONSTRAINT IF EXISTS "invoice_lines_vat_basis_chk";
ALTER TABLE "invoice_lines"
  ADD CONSTRAINT "invoice_lines_vat_basis_chk" CHECK (
    ("vat_rate" <> 0 AND "vat_basis" IS NULL)
    OR (
      "vat_rate" = 0
      AND ("vat_basis" IS NULL OR length(trim("vat_basis")) >= 3)
    )
  );

CREATE TRIGGER trg_invoice_lines_reject_issued_mutation
BEFORE UPDATE OR DELETE ON invoice_lines
FOR EACH ROW
EXECUTE FUNCTION invoice_lines_reject_issued_mutation();

-- ---------------------------------------------------------------------------
-- Drop one-credit-note-per-invoice UNIQUE (cumulative rule replaces it)
-- ---------------------------------------------------------------------------

DROP INDEX IF EXISTS "invoices_one_credit_note_per_invoice_uidx";

-- ---------------------------------------------------------------------------
-- Cumulative credit-note guard (23P07 → CREDIT_NOTE_EXCEEDS_ORIGINAL)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION invoices_credit_note_cumulative_guard()
RETURNS TRIGGER AS $$
DECLARE
  original_gross NUMERIC(12, 2);
  existing_sum NUMERIC(12, 2);
BEGIN
  IF NEW.document_type <> 'CREDIT_NOTE' OR NEW.references_invoice_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT gross_amount INTO original_gross
  FROM invoices
  WHERE id = NEW.references_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'credit note references missing invoice %', NEW.references_invoice_id
      USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(SUM(gross_amount), 0) INTO existing_sum
  FROM invoices
  WHERE references_invoice_id = NEW.references_invoice_id
    AND document_type = 'CREDIT_NOTE'
    AND id IS DISTINCT FROM NEW.id;

  IF existing_sum + NEW.gross_amount > original_gross THEN
    RAISE EXCEPTION
      'credit note cumulative gross % + % exceeds original %',
      existing_sum, NEW.gross_amount, original_gross
      USING ERRCODE = '23P07';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoices_credit_note_cumulative_guard ON invoices;
CREATE TRIGGER trg_invoices_credit_note_cumulative_guard
BEFORE INSERT OR UPDATE ON invoices
FOR EACH ROW
EXECUTE FUNCTION invoices_credit_note_cumulative_guard();

-- ---------------------------------------------------------------------------
-- AFTER INSERT: cancel original ONLY when credit note gross = original gross
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION invoices_after_insert_credit_note()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.document_type = 'CREDIT_NOTE'
     AND NEW.status = 'ISSUED'
     AND NEW.references_invoice_id IS NOT NULL THEN
    -- Full cancellation only: partial credits leave the original ISSUED.
    UPDATE invoices
    SET
      status = 'CANCELLED_BY_CREDIT_NOTE',
      updated_at = CURRENT_TIMESTAMP
    WHERE id = NEW.references_invoice_id
      AND status = 'ISSUED'
      AND gross_amount = NEW.gross_amount;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_invoices_after_insert_credit_note ON invoices;
CREATE TRIGGER trg_invoices_after_insert_credit_note
AFTER INSERT ON invoices
FOR EACH ROW
EXECUTE FUNCTION invoices_after_insert_credit_note();

-- ---------------------------------------------------------------------------
-- Immutability: allow ISSUED→CANCELLED_BY_CREDIT_NOTE only for a FULL credit
-- note (gross_amount of the referencing CREDIT_NOTE = OLD.gross_amount).
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_invoices_reject_issued_mutation ON invoices;

CREATE OR REPLACE FUNCTION invoices_reject_issued_mutation()
RETURNS TRIGGER AS $$
DECLARE
  only_operational boolean;
  only_status_cancel boolean;
  has_full_credit_note boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE') THEN
      RAISE EXCEPTION 'invoices: issued invoice % is immutable', OLD.id
        USING ERRCODE = '23P02';
    END IF;
    RETURN OLD;
  END IF;

  -- UPDATE
  IF OLD.status NOT IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE') THEN
    RETURN NEW;
  END IF;

  only_operational :=
    NEW.id IS NOT DISTINCT FROM OLD.id
    AND NEW.number IS NOT DISTINCT FROM OLD.number
    AND NEW.status IS NOT DISTINCT FROM OLD.status
    AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
    AND NEW.issued_at IS NOT DISTINCT FROM OLD.issued_at
    AND NEW.issued_by IS NOT DISTINCT FROM OLD.issued_by
    AND NEW.client_legal_name IS NOT DISTINCT FROM OLD.client_legal_name
    AND NEW.client_eik IS NOT DISTINCT FROM OLD.client_eik
    AND NEW.client_vat_number IS NOT DISTINCT FROM OLD.client_vat_number
    AND NEW.client_registered_address IS NOT DISTINCT FROM OLD.client_registered_address
    AND NEW.client_legal_representative IS NOT DISTINCT FROM OLD.client_legal_representative
    AND NEW.client_email IS NOT DISTINCT FROM OLD.client_email
    AND NEW.client_phone IS NOT DISTINCT FROM OLD.client_phone
    AND NEW.currency IS NOT DISTINCT FROM OLD.currency
    AND NEW.net_amount IS NOT DISTINCT FROM OLD.net_amount
    AND NEW.vat_amount IS NOT DISTINCT FROM OLD.vat_amount
    AND NEW.gross_amount IS NOT DISTINCT FROM OLD.gross_amount
    AND NEW.notes IS NOT DISTINCT FROM OLD.notes
    AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
    AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
    AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
    AND NEW.references_invoice_id IS NOT DISTINCT FROM OLD.references_invoice_id
    AND NEW.credit_note_reason IS NOT DISTINCT FROM OLD.credit_note_reason
    AND NEW.billing_month IS NOT DISTINCT FROM OLD.billing_month
    AND NEW.site_id IS NOT DISTINCT FROM OLD.site_id
    AND NEW.due_date IS NOT DISTINCT FROM OLD.due_date;
  -- email_sent_at / email_last_error / updated_at may differ

  IF only_operational THEN
    RETURN NEW;
  END IF;

  -- Credit-note cancellation path (ISSUED → CANCELLED_BY_CREDIT_NOTE)
  -- Allowed only when a referencing CREDIT_NOTE exists whose gross_amount
  -- equals the original's gross_amount (full cancellation). A partial credit
  -- must not change the original's status at all.
  IF OLD.status = 'ISSUED' AND NEW.status = 'CANCELLED_BY_CREDIT_NOTE' THEN
    only_status_cancel :=
      NEW.id IS NOT DISTINCT FROM OLD.id
      AND NEW.number IS NOT DISTINCT FROM OLD.number
      AND NEW.client_id IS NOT DISTINCT FROM OLD.client_id
      AND NEW.issued_at IS NOT DISTINCT FROM OLD.issued_at
      AND NEW.issued_by IS NOT DISTINCT FROM OLD.issued_by
      AND NEW.client_legal_name IS NOT DISTINCT FROM OLD.client_legal_name
      AND NEW.client_eik IS NOT DISTINCT FROM OLD.client_eik
      AND NEW.client_vat_number IS NOT DISTINCT FROM OLD.client_vat_number
      AND NEW.client_registered_address IS NOT DISTINCT FROM OLD.client_registered_address
      AND NEW.client_legal_representative IS NOT DISTINCT FROM OLD.client_legal_representative
      AND NEW.client_email IS NOT DISTINCT FROM OLD.client_email
      AND NEW.client_phone IS NOT DISTINCT FROM OLD.client_phone
      AND NEW.currency IS NOT DISTINCT FROM OLD.currency
      AND NEW.net_amount IS NOT DISTINCT FROM OLD.net_amount
      AND NEW.vat_amount IS NOT DISTINCT FROM OLD.vat_amount
      AND NEW.gross_amount IS NOT DISTINCT FROM OLD.gross_amount
      AND NEW.notes IS NOT DISTINCT FROM OLD.notes
      AND NEW.created_by IS NOT DISTINCT FROM OLD.created_by
      AND NEW.created_at IS NOT DISTINCT FROM OLD.created_at
      AND NEW.document_type IS NOT DISTINCT FROM OLD.document_type
      AND NEW.references_invoice_id IS NOT DISTINCT FROM OLD.references_invoice_id
      AND NEW.credit_note_reason IS NOT DISTINCT FROM OLD.credit_note_reason
      AND NEW.billing_month IS NOT DISTINCT FROM OLD.billing_month
      AND NEW.site_id IS NOT DISTINCT FROM OLD.site_id
      AND NEW.due_date IS NOT DISTINCT FROM OLD.due_date
      AND NEW.email_sent_at IS NOT DISTINCT FROM OLD.email_sent_at
      AND NEW.email_last_error IS NOT DISTINCT FROM OLD.email_last_error;

    IF only_status_cancel THEN
      SELECT EXISTS (
        SELECT 1 FROM invoices
        WHERE references_invoice_id = OLD.id
          AND document_type = 'CREDIT_NOTE'
          AND status = 'ISSUED'
          AND id <> OLD.id
          AND gross_amount = OLD.gross_amount
      ) INTO has_full_credit_note;

      IF has_full_credit_note THEN
        RETURN NEW;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'invoices: issued invoice % is immutable', OLD.id
    USING ERRCODE = '23P02';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_invoices_reject_issued_mutation
BEFORE UPDATE OR DELETE ON invoices
FOR EACH ROW
EXECUTE FUNCTION invoices_reject_issued_mutation();
