-- Task 25: service-report email_events reference visit_id (not invoice_id).

ALTER TABLE "email_events"
  ADD COLUMN IF NOT EXISTS "visit_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'email_events_visit_id_fkey'
  ) THEN
    ALTER TABLE "email_events"
      ADD CONSTRAINT "email_events_visit_id_fkey"
      FOREIGN KEY ("visit_id") REFERENCES "visits"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "email_events" DROP CONSTRAINT IF EXISTS "email_events_kind_target_chk";

ALTER TABLE "email_events"
  ADD CONSTRAINT "email_events_kind_target_chk" CHECK (
    (
      "kind" IN ('INVOICE', 'REMINDER')
      AND "invoice_id" IS NOT NULL
      AND "notification_id" IS NULL
      AND "visit_id" IS NULL
    )
    OR (
      "kind" = 'NOTIFICATION'
      AND "notification_id" IS NOT NULL
      AND "invoice_id" IS NULL
      AND "visit_id" IS NULL
    )
    OR (
      "kind" = 'SERVICE_REPORT'
      AND "visit_id" IS NOT NULL
      AND "invoice_id" IS NULL
      AND "notification_id" IS NULL
    )
  );

CREATE INDEX IF NOT EXISTS "email_events_visit_id_created_at_idx"
  ON "email_events" ("visit_id", "created_at" DESC);
