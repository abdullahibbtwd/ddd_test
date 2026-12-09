-- Task 31 (part 2):
-- - M6: Invoice cancellation (cancel_reason, cancelled_at, cancelled_by, trigger & constraint)
-- - N1: Remove duplicate import_review_rows from DRY_RUN batches when a COMMITTED batch exists
-- - N2: Clean trailing site-counter suffixes from clients.name
-- - N4: Backfill invoices.site_id and invoices.area_id from linked visits when missing

-- ---------------------------------------------------------------------------
-- M6: Invoice cancellation columns & constraints
-- ---------------------------------------------------------------------------

ALTER TABLE "invoices"
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "cancelled_at" TIMESTAMPTZ,
  ADD COLUMN "cancelled_by" UUID;

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancelled_by_fkey"
  FOREIGN KEY ("cancelled_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_draft_issued_consistency_chk";

ALTER TABLE "invoices" ADD CONSTRAINT "invoices_draft_issued_consistency_chk"
  CHECK (
    (
      "status" = 'DRAFT'
      AND "number" IS NULL
      AND "issued_at" IS NULL
      AND "issued_by" IS NULL
      AND "client_legal_name" IS NULL
      AND "client_eik" IS NULL
      AND "client_vat_number" IS NULL
      AND "client_registered_address" IS NULL
      AND "client_legal_representative" IS NULL
      AND "client_email" IS NULL
      AND "client_phone" IS NULL
      AND "cancel_reason" IS NULL
    )
    OR
    (
      "status" IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE')
      AND "number" IS NOT NULL
      AND "issued_at" IS NOT NULL
      AND "issued_by" IS NOT NULL
      AND "client_legal_name" IS NOT NULL
      AND "client_eik" IS NOT NULL
      AND "client_vat_number" IS NOT NULL
      AND "client_registered_address" IS NOT NULL
      AND "client_legal_representative" IS NOT NULL
    )
    OR
    (
      "status" = 'CANCELLED'
      AND "cancel_reason" IS NOT NULL
      AND length(trim("cancel_reason")) >= 3
      AND (
        (
          "number" IS NULL
          AND "issued_at" IS NULL
          AND "issued_by" IS NULL
        )
        OR
        (
          "number" IS NOT NULL
          AND "issued_at" IS NOT NULL
          AND "issued_by" IS NOT NULL
          AND "client_legal_name" IS NOT NULL
          AND "client_eik" IS NOT NULL
          AND "client_vat_number" IS NOT NULL
          AND "client_registered_address" IS NOT NULL
          AND "client_legal_representative" IS NOT NULL
        )
      )
    )
  );

-- Allow re-invoicing a (site_id, billing_month) if the prior invoice was cancelled.
DROP INDEX IF EXISTS "invoices_site_billing_month_uidx";
CREATE UNIQUE INDEX "invoices_site_billing_month_uidx"
  ON "invoices" ("site_id", "billing_month")
  WHERE "document_type" = 'INVOICE' AND "site_id" IS NOT NULL AND "status" <> 'CANCELLED';

-- Update issued-immutability trigger to allow ISSUED -> CANCELLED with a reason,
-- and protect CANCELLED rows from further mutation or deletion.
CREATE OR REPLACE FUNCTION invoices_reject_issued_mutation()
RETURNS TRIGGER AS $$
DECLARE
  only_operational boolean;
  only_status_cancel boolean;
  only_direct_cancel boolean;
  has_full_credit_note boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE', 'CANCELLED') THEN
      RAISE EXCEPTION 'invoices: issued invoice % is immutable', OLD.id
        USING ERRCODE = '23P02';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status NOT IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE', 'CANCELLED') THEN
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
    AND NEW.cancel_reason IS NOT DISTINCT FROM OLD.cancel_reason
    AND NEW.cancelled_at IS NOT DISTINCT FROM OLD.cancelled_at
    AND NEW.cancelled_by IS NOT DISTINCT FROM OLD.cancelled_by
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
      AND NEW.cancel_reason IS NOT DISTINCT FROM OLD.cancel_reason
      AND NEW.cancelled_at IS NOT DISTINCT FROM OLD.cancelled_at
      AND NEW.cancelled_by IS NOT DISTINCT FROM OLD.cancelled_by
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

  IF OLD.status = 'ISSUED' AND NEW.status = 'CANCELLED' THEN
    only_direct_cancel :=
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
      AND NEW.email_last_error IS NOT DISTINCT FROM OLD.email_last_error
      AND NEW.cancel_reason IS NOT NULL
      AND length(trim(NEW.cancel_reason)) >= 3;

    IF only_direct_cancel THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'invoices: issued invoice % is immutable', OLD.id
    USING ERRCODE = '23P02';
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- N1: Delete duplicate import_review_rows from DRY_RUN batches when a
--     COMMITTED batch exists.
-- ---------------------------------------------------------------------------

DELETE FROM "import_review_rows"
WHERE "batch_id" IN (
  SELECT "id" FROM "import_batches" WHERE "status" = 'DRY_RUN'
)
AND EXISTS (
  SELECT 1 FROM "import_batches" WHERE "status" = 'COMMITTED'
);

-- ---------------------------------------------------------------------------
-- N2: Clean trailing site-counter suffixes from existing clients.name
-- ---------------------------------------------------------------------------

UPDATE "clients"
SET "name" = trim(
  regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace("name", '[\s.,;:\-–—]*\(\s*\d+\s*\)[\s.,;:\-–—]*$', '', 'g'),
        '\s*[-–—,.;:]\s*\d+\s*$', '', 'g'
      ),
      '\s+\d+\s*$', '', 'g'
    ),
    '[\s.,;:\-–—]+$', '', 'g'
  )
)
WHERE "name" ~ '(\(\s*\d+\s*\)|[-–—,.;:]\s*\d+|\s+\d+)\s*$'
  AND length(trim(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace("name", '[\s.,;:\-–—]*\(\s*\d+\s*\)[\s.,;:\-–—]*$', '', 'g'),
          '\s*[-–—,.;:]\s*\d+\s*$', '', 'g'
        ),
        '\s+\d+\s*$', '', 'g'
      ),
      '[\s.,;:\-–—]+$', '', 'g'
    )
  )) > 0;

-- ---------------------------------------------------------------------------
-- N4: Backfill invoices.site_id and invoices.area_id from linked visits
-- ---------------------------------------------------------------------------

UPDATE "invoices" AS i
SET
  "site_id" = COALESCE(i."site_id", v."site_id"),
  "area_id" = COALESCE(i."area_id", s."area_id")
FROM "invoice_visit" AS iv
JOIN "visits" AS v ON v."id" = iv."visit_id"
JOIN "sites" AS s ON s."id" = v."site_id"
WHERE iv."invoice_id" = i."id"
  AND i."status" = 'DRAFT'
  AND (i."site_id" IS NULL OR i."area_id" IS NULL);
