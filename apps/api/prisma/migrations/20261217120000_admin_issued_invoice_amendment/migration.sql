-- Administrator may amend ISSUED invoices (same number) when the API sets
-- transaction-local app.allow_issued_invoice_mutation = 'true'.
-- Number / identity stay immutable. DELETE of issued/cancelled stays forbidden.
-- Direct SQL and non-admin API writes still hit 23P02.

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

  IF current_setting('app.allow_issued_invoice_mutation', true) = 'true' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.number IS DISTINCT FROM OLD.number
       OR NEW.document_type IS DISTINCT FROM OLD.document_type
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'invoices: issued invoice % number/identity is immutable', OLD.id
        USING ERRCODE = '23P02';
    END IF;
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

CREATE OR REPLACE FUNCTION invoice_lines_reject_issued_mutation()
RETURNS TRIGGER AS $$
DECLARE
  parent_status "InvoiceStatus";
  parent_id uuid;
BEGIN
  parent_id := COALESCE(NEW.invoice_id, OLD.invoice_id);

  SELECT status INTO parent_status
  FROM invoices
  WHERE id = parent_id;

  IF parent_status IN ('ISSUED', 'CANCELLED_BY_CREDIT_NOTE', 'CANCELLED') THEN
    IF current_setting('app.allow_issued_invoice_mutation', true) = 'true' THEN
      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'invoice_lines: parent invoice % is issued and immutable', parent_id
      USING ERRCODE = '23P02';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Recalculate header totals for DRAFT always, and for ISSUED when an admin
-- amendment is in progress (same transaction-local flag).
CREATE OR REPLACE FUNCTION invoice_lines_maintain_totals()
RETURNS TRIGGER AS $$
DECLARE
  parent_id uuid;
  parent_status "InvoiceStatus";
  sum_net numeric(12,2);
  sum_vat numeric(12,2);
  allow_issued boolean;
BEGIN
  parent_id := COALESCE(NEW.invoice_id, OLD.invoice_id);

  SELECT status INTO parent_status
  FROM invoices
  WHERE id = parent_id;

  allow_issued := current_setting('app.allow_issued_invoice_mutation', true) = 'true';

  IF parent_status IS DISTINCT FROM 'DRAFT' AND NOT allow_issued THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  SELECT
    COALESCE(SUM(line_total), 0),
    COALESCE(SUM(vat_amount), 0)
  INTO sum_net, sum_vat
  FROM invoice_lines
  WHERE invoice_id = parent_id;

  UPDATE invoices
  SET
    net_amount = sum_net,
    vat_amount = sum_vat,
    gross_amount = sum_net + sum_vat,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = parent_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
