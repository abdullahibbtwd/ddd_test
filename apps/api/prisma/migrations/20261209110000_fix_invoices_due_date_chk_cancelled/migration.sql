-- Allow CANCELLED invoices to have either NULL due_date (cancelled from DRAFT)
-- or non-NULL due_date (cancelled from ISSUED).
ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "invoices_due_date_chk";
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_due_date_chk"
  CHECK (
    ("status" = 'DRAFT' AND "due_date" IS NULL)
    OR
    ("status" = 'CANCELLED')
    OR
    ("status" NOT IN ('DRAFT', 'CANCELLED') AND "due_date" IS NOT NULL)
  );
