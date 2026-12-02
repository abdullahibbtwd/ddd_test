-- Task 23: High-severity QA defects (D3/D4/D7/D9/D24/D26/D29)
--   * AgreementServiceType enum; remap agreements.service_type from ServiceType
--   * invoices.area_id snapshot + site_id/area_id backfill for revenue report
--   * Indexes for revenue by site / by area
--
-- Mapping (D24): INSECT_CONTROL|RODENT_CONTROL|DISINFECTION → SMS; OTHER → OTHER.
-- No FOOD_SAMPLING mapping from old ServiceType vocabulary (new value only).
-- QA data had meaningless ServiceType values on agreements; reset clears them.

-- ---------------------------------------------------------------------------
-- AgreementServiceType + column conversion
-- ---------------------------------------------------------------------------

DO $$ BEGIN
  CREATE TYPE "AgreementServiceType" AS ENUM ('SMS', 'FOOD_SAMPLING', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Add a temporary column, map, swap (skip if already converted).
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'agreements'
      AND column_name = 'service_type'
      AND udt_name = 'ServiceType'
  ) THEN
    ALTER TABLE "agreements" ADD COLUMN "service_type_new" "AgreementServiceType";
    UPDATE "agreements"
    SET "service_type_new" = CASE
      WHEN "service_type"::text IN ('INSECT_CONTROL', 'RODENT_CONTROL', 'DISINFECTION')
        THEN 'SMS'::"AgreementServiceType"
      WHEN "service_type"::text = 'OTHER' THEN 'OTHER'::"AgreementServiceType"
      ELSE 'SMS'::"AgreementServiceType"
    END;
    ALTER TABLE "agreements" ALTER COLUMN "service_type_new" SET NOT NULL;
    ALTER TABLE "agreements" DROP COLUMN "service_type";
    ALTER TABLE "agreements" RENAME COLUMN "service_type_new" TO "service_type";
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- invoice.area_id snapshot (D29)
-- ---------------------------------------------------------------------------

ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "area_id" UUID;

DO $$ BEGIN
  ALTER TABLE "invoices"
    ADD CONSTRAINT "invoices_area_id_fkey"
    FOREIGN KEY ("area_id") REFERENCES "areas"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Issued invoices are immutable (trg_invoices_reject_issued_mutation compares
-- site_id), so the backfill must run with that trigger disabled. Without this the
-- migration fails on any database that already has ISSUED invoices linked to visits.
ALTER TABLE "invoices" DISABLE TRIGGER "trg_invoices_reject_issued_mutation";

-- Backfill site_id from invoice_visit → visits where still NULL.
-- One invoice per (derived site_id, billing_month); skip collisions with
-- invoices_site_billing_month_uidx (another invoice already owns that key,
-- or multiple NULL-site invoices would fight for the same key).
WITH candidates AS (
  SELECT DISTINCT ON (v.site_id, i.billing_month)
    i.id AS invoice_id,
    v.site_id
  FROM "invoices" i
  JOIN "invoice_visit" iv ON iv.invoice_id = i.id
  JOIN "visits" v ON v.id = iv.visit_id
  WHERE i.site_id IS NULL
    AND i.document_type = 'INVOICE'
  ORDER BY v.site_id, i.billing_month, i.id
)
UPDATE "invoices" i
SET "site_id" = c.site_id
FROM candidates c
WHERE i.id = c.invoice_id
  AND NOT EXISTS (
    SELECT 1 FROM "invoices" x
    WHERE x.site_id = c.site_id
      AND x.billing_month IS NOT DISTINCT FROM i.billing_month
      AND x.document_type = 'INVOICE'
      AND x.id <> i.id
  );

-- Backfill area_id from sites for any invoice that has site_id.
UPDATE "invoices" i
SET "area_id" = s.area_id
FROM "sites" s
WHERE i.site_id = s.id
  AND i.area_id IS NULL;

ALTER TABLE "invoices" ENABLE TRIGGER "trg_invoices_reject_issued_mutation";

CREATE INDEX IF NOT EXISTS "invoices_site_id_issued_at_idx"
  ON "invoices" ("site_id", "issued_at");

CREATE INDEX IF NOT EXISTS "invoices_area_id_issued_at_idx"
  ON "invoices" ("area_id", "issued_at");
