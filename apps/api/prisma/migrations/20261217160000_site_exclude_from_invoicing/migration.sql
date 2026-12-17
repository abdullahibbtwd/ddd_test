-- Per-site "Без фактура". Existing and new sites stay invoiceable until the box is checked.
ALTER TABLE "sites"
  ADD COLUMN "exclude_from_invoicing" BOOLEAN NOT NULL DEFAULT false;
