-- Services a client actually buys. Empty array keeps the old rule:
-- a site with no pest-control subscription is still "without subscription".
CREATE TYPE "ClientService" AS ENUM (
  'PEST_CONTROL',
  'HEALTH_CERTIFICATES',
  'SMS',
  'FOOD_SAMPLING'
);

ALTER TABLE "clients"
  ADD COLUMN "services" "ClientService"[] NOT NULL DEFAULT ARRAY[]::"ClientService"[];

ALTER TABLE "clients"
  ADD CONSTRAINT "clients_services_unique_chk"
  CHECK (array_elements_are_unique("services"));
