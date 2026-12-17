-- Protocol letterhead contact details, and which DDD column a biocide fills.
ALTER TABLE "company_profile"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "email" TEXT;

ALTER TABLE "products"
  ADD COLUMN "service_type" "ServiceType";

-- Freeze the protocol column with the rest of the product snapshot.
CREATE OR REPLACE FUNCTION invoices_snapshot_visit_products_on_issue()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'ISSUED'
     AND (OLD.status IS DISTINCT FROM NEW.status)
     AND NEW.document_type = 'INVOICE'
  THEN
    UPDATE visits v
    SET
      visit_products_snapshot = COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'productId', p.id,
            'name', p.name,
            'activeSubstances', to_jsonb(p.active_substances),
            'formulation', p.formulation,
            'serviceType', to_jsonb(p.service_type),
            'permitNumber', p.permit_number,
            'antidote', p.antidote,
            'ventilationPeriod', p.ventilation_period,
            'exposurePeriod', p.exposure_period,
            'recommendations', p.recommendations,
            'quantity', vp.quantity::text,
            'unit', vp.unit,
            'notes', vp.notes
          )
          ORDER BY p.name
        )
        FROM visit_products vp
        JOIN products p ON p.id = vp.product_id
        WHERE vp.visit_id = v.id
      ), '[]'::jsonb),
      updated_at = now()
    WHERE v.id IN (
      SELECT iv.visit_id FROM invoice_visit iv WHERE iv.invoice_id = NEW.id
    )
    AND v.visit_products_snapshot IS NULL;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
