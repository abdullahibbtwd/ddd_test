-- Task 20b: food schedule due notifies once per occurrence.
-- Nullable due_date_of_this_notification is set for FOOD_SCHEDULE_DUE only.
-- Both partial unique indexes use NULLS NOT DISTINCT so non-food rows
-- (due_date NULL) still dedupe on a same-day re-sweep.

ALTER TABLE "notifications"
  ADD COLUMN "due_date_of_this_notification" DATE;

DROP INDEX IF EXISTS "notifications_user_dedup_uidx";
DROP INDEX IF EXISTS "notifications_client_dedup_uidx";

CREATE UNIQUE INDEX "notifications_user_dedup_uidx"
  ON "notifications" (
    "recipient_user_id",
    "kind",
    "entity_type",
    "entity_id",
    "threshold_day",
    "due_date_of_this_notification"
  )
  NULLS NOT DISTINCT
  WHERE "recipient_user_id" IS NOT NULL;

CREATE UNIQUE INDEX "notifications_client_dedup_uidx"
  ON "notifications" (
    "recipient_client_id",
    "kind",
    "entity_type",
    "entity_id",
    "threshold_day",
    "due_date_of_this_notification"
  )
  NULLS NOT DISTINCT
  WHERE "recipient_client_id" IS NOT NULL;

-- Immutability trigger must reject changes to the new column.
CREATE OR REPLACE FUNCTION notifications_reject_content_update()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id
    OR NEW.recipient_client_id IS DISTINCT FROM OLD.recipient_client_id
    OR NEW.recipient_type IS DISTINCT FROM OLD.recipient_type
    OR NEW.kind IS DISTINCT FROM OLD.kind
    OR NEW.entity_type IS DISTINCT FROM OLD.entity_type
    OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
    OR NEW.threshold_day IS DISTINCT FROM OLD.threshold_day
    OR NEW.due_date_of_this_notification IS DISTINCT FROM OLD.due_date_of_this_notification
    OR NEW.priority IS DISTINCT FROM OLD.priority
    OR NEW.title_i18n_key IS DISTINCT FROM OLD.title_i18n_key
    OR NEW.body_i18n_key IS DISTINCT FROM OLD.body_i18n_key
    OR NEW.body_params IS DISTINCT FROM OLD.body_params
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'notifications content is immutable (only read_at and dismissed_at may change)'
      USING ERRCODE = '23P06';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
