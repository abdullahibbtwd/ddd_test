-- Task 34: idempotency ledger for offline sync. Visits keep their own
-- client_mutation_id column (Task 13); products, point checks, visit cash
-- payments and visit invoices record their client UUID here instead, because
-- a product add can merge into an existing row.

CREATE TABLE "client_mutations" (
    "created_by" UUID NOT NULL,
    "client_mutation_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_mutations_pkey" PRIMARY KEY ("created_by", "client_mutation_id")
);

ALTER TABLE "client_mutations" ADD CONSTRAINT "client_mutations_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
