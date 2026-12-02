-- Task 22 follow-up: credit-note cap vs current outstanding.
-- Semantics (chosen): Σ payments + Σ credit notes ≤ original gross.
-- A new credit may not exceed gross − payments − prior credits.
-- Debit notes do not raise the credit ceiling.
-- SQLSTATE 23P07 → API 409 CREDIT_NOTE_EXCEEDS_ORIGINAL (unchanged).

CREATE OR REPLACE FUNCTION invoices_credit_note_cumulative_guard()
RETURNS TRIGGER AS $$
DECLARE
  original_gross NUMERIC(12, 2);
  existing_sum NUMERIC(12, 2);
  payments_sum NUMERIC(12, 2);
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

  SELECT COALESCE(SUM(amount), 0) INTO payments_sum
  FROM payments
  WHERE invoice_id = NEW.references_invoice_id;

  IF payments_sum + existing_sum + NEW.gross_amount > original_gross THEN
    RAISE EXCEPTION
      'credit note payments % + credits % + % exceeds original %',
      payments_sum, existing_sum, NEW.gross_amount, original_gross
      USING ERRCODE = '23P07';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
