-- Task 29: supplier snapshot on invoices, visit collections, handover is
-- application-checked (no negative-balance feature), area name cleanup.

-- ---------------------------------------------------------------------------
-- Supplier snapshot (H3). Null on drafts; set at issue; immutable after.
-- ---------------------------------------------------------------------------

ALTER TABLE "invoices"
  ADD COLUMN "supplier_name" TEXT,
  ADD COLUMN "supplier_eik" TEXT,
  ADD COLUMN "supplier_vat" TEXT,
  ADD COLUMN "supplier_address" TEXT,
  ADD COLUMN "supplier_iban" TEXT;

UPDATE "invoices" AS i
SET
  supplier_name = c.legal_name,
  supplier_eik = c.eik,
  supplier_vat = c.vat_number,
  supplier_address = c.registered_address,
  supplier_iban = c.iban
FROM "company_profile" AS c
WHERE c.id = 'default'
  AND i.status <> 'DRAFT'
  AND i.supplier_name IS NULL;

-- Keep supplier columns in the issued-immutability equality lists so a later
-- company-profile edit cannot rewrite an issued document.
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
    AND NEW.supplier_name IS NOT DISTINCT FROM OLD.supplier_name
    AND NEW.supplier_eik IS NOT DISTINCT FROM OLD.supplier_eik
    AND NEW.supplier_vat IS NOT DISTINCT FROM OLD.supplier_vat
    AND NEW.supplier_address IS NOT DISTINCT FROM OLD.supplier_address
    AND NEW.supplier_iban IS NOT DISTINCT FROM OLD.supplier_iban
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

  IF only_operational THEN
    RETURN NEW;
  END IF;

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
      AND NEW.supplier_name IS NOT DISTINCT FROM OLD.supplier_name
      AND NEW.supplier_eik IS NOT DISTINCT FROM OLD.supplier_eik
      AND NEW.supplier_vat IS NOT DISTINCT FROM OLD.supplier_vat
      AND NEW.supplier_address IS NOT DISTINCT FROM OLD.supplier_address
      AND NEW.supplier_iban IS NOT DISTINCT FROM OLD.supplier_iban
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

-- ---------------------------------------------------------------------------
-- Visit collection (H6)
-- ---------------------------------------------------------------------------

ALTER TABLE "visits"
  ADD COLUMN "amount_collected" NUMERIC(12, 2),
  ADD COLUMN "payment_method" "PaymentMethod";

ALTER TABLE "visits" ADD CONSTRAINT "visits_amount_collected_chk"
  CHECK ("amount_collected" IS NULL OR "amount_collected" > 0);

ALTER TABLE "visits" ADD CONSTRAINT "visits_payment_method_chk"
  CHECK (
    "payment_method" IS NULL
    OR "payment_method" IN ('CASH', 'BANK_TRANSFER', 'CARD')
  );

ALTER TABLE "visits" ADD CONSTRAINT "visits_collection_pair_chk"
  CHECK (
    ("amount_collected" IS NULL AND "payment_method" IS NULL)
    OR ("amount_collected" IS NOT NULL AND "payment_method" IS NOT NULL)
  );

-- Visit-linked payments may exist before an invoice (cash collected on site).
ALTER TABLE "payments" ALTER COLUMN "invoice_id" DROP NOT NULL;

ALTER TABLE "payments" ADD COLUMN "visit_id" UUID;

ALTER TABLE "payments" ADD CONSTRAINT "payments_visit_id_fkey"
  FOREIGN KEY ("visit_id") REFERENCES "visits"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "payments_visit_id_idx" ON "payments" ("visit_id");

ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_or_visit_chk"
  CHECK ("invoice_id" IS NOT NULL OR "visit_id" IS NOT NULL);

CREATE OR REPLACE FUNCTION payments_guard()
RETURNS TRIGGER AS $$
DECLARE
  inv_gross numeric(12,2);
  inv_status "InvoiceStatus";
  paid_sum numeric(12,2);
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payments: payment rows are immutable'
      USING ERRCODE = '23P02';
  END IF;

  -- Visit collection with no invoice yet: cash ledger only, no overpay check.
  IF NEW.invoice_id IS NULL THEN
    IF NEW.visit_id IS NULL THEN
      RAISE EXCEPTION 'payments: invoice_id or visit_id is required'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT gross_amount, status INTO inv_gross, inv_status
  FROM invoices
  WHERE id = NEW.invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payments: invoice % not found', NEW.invoice_id
      USING ERRCODE = '23503';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO paid_sum
  FROM payments
  WHERE invoice_id = NEW.invoice_id;

  IF paid_sum + NEW.amount > inv_gross THEN
    RAISE EXCEPTION
      'payments: amount would exceed outstanding (paid=% + new=% > gross=%)',
      paid_sum, NEW.amount, inv_gross
      USING ERRCODE = '23P03';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Area names imported without a city prefix (M3). Skip when the target exists.
-- ---------------------------------------------------------------------------

UPDATE "areas" AS a
SET name = 'София - 3 месечие', updated_at = CURRENT_TIMESTAMP
WHERE a.name = '3 месечие'
  AND NOT EXISTS (
    SELECT 1 FROM "areas" AS o WHERE lower(o.name) = lower('София - 3 месечие')
  );

UPDATE "areas" AS a
SET name = 'София - Училища', updated_at = CURRENT_TIMESTAMP
WHERE a.name = 'Училища'
  AND NOT EXISTS (
    SELECT 1 FROM "areas" AS o WHERE lower(o.name) = lower('София - Училища')
  );
