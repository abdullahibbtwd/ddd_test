-- CreateEnum
CREATE TYPE "ImportBatchStatus" AS ENUM ('DRY_RUN', 'COMMITTED', 'ROLLED_BACK');

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "status" "ImportBatchStatus" NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stats" JSONB NOT NULL,
    "plan" JSONB,

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_review_rows" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "row_number" INTEGER NOT NULL,
    "entity_type" TEXT NOT NULL,
    "raw_data" JSONB NOT NULL,
    "issue" TEXT NOT NULL,
    "resolution" TEXT NOT NULL,

    CONSTRAINT "import_review_rows_pkey" PRIMARY KEY ("id")
);

-- AlterTable: clients / sites / audit_log get import_batch_id
ALTER TABLE "clients" ADD COLUMN "import_batch_id" UUID;
ALTER TABLE "sites" ADD COLUMN "import_batch_id" UUID;
ALTER TABLE "audit_log" ADD COLUMN "import_batch_id" UUID;

-- FKs: deleting a batch cascades imported clients/sites + review rows.
-- Sites must be deleted before clients (sites_client_id_fkey is RESTRICT),
-- so we rely on an explicit rollback service AND ON DELETE CASCADE from the
-- batch. Postgres resolves sibling cascades safely when both child tables
-- reference the deleted parent.
ALTER TABLE "import_review_rows" ADD CONSTRAINT "import_review_rows_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "clients" ADD CONSTRAINT "clients_import_batch_id_fkey"
  FOREIGN KEY ("import_batch_id") REFERENCES "import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "sites" ADD CONSTRAINT "sites_import_batch_id_fkey"
  FOREIGN KEY ("import_batch_id") REFERENCES "import_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Indexes
CREATE INDEX "import_review_rows_batch_entity_idx" ON "import_review_rows" ("batch_id", "entity_type");
CREATE INDEX "clients_import_batch_id_idx" ON "clients" ("import_batch_id");
CREATE INDEX "sites_import_batch_id_idx" ON "sites" ("import_batch_id");
CREATE INDEX "audit_log_import_batch_id_idx" ON "audit_log" ("import_batch_id");

-- sites.client_id is ON DELETE RESTRICT, so sibling CASCADE from import_batches
-- is order-sensitive. Delete sites before clients when a batch is removed.
CREATE OR REPLACE FUNCTION import_batch_pre_delete() RETURNS trigger AS $$
BEGIN
  DELETE FROM sites WHERE import_batch_id = OLD.id;
  DELETE FROM clients WHERE import_batch_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER import_batches_pre_delete
  BEFORE DELETE ON import_batches
  FOR EACH ROW
  EXECUTE FUNCTION import_batch_pre_delete();

-- Row-level audit (required by audit.spec guard for every public table).
SELECT audit_attach('import_batches', ARRAY[]::text[], ARRAY[]::text[]);
SELECT audit_attach('import_review_rows', ARRAY[]::text[], ARRAY[]::text[]);
