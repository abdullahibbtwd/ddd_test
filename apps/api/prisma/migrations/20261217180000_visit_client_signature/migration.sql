-- Optional on-screen client signature for the service report.
-- All three columns are null, or all three are set.
ALTER TABLE "visits"
  ADD COLUMN "client_signed_name" TEXT,
  ADD COLUMN "client_signed_at" TIMESTAMPTZ,
  ADD COLUMN "client_signature_file_id" UUID;

ALTER TABLE "visits"
  ADD CONSTRAINT "visits_client_signature_file_id_fkey"
  FOREIGN KEY ("client_signature_file_id") REFERENCES "stored_files"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "visits_client_signature_file_id_key"
  ON "visits"("client_signature_file_id");

ALTER TABLE "visits"
  ADD CONSTRAINT "visits_client_signature_complete_chk"
  CHECK (
    (
      "client_signed_name" IS NULL
      AND "client_signed_at" IS NULL
      AND "client_signature_file_id" IS NULL
    )
    OR (
      "client_signed_name" IS NOT NULL
      AND char_length("client_signed_name") BETWEEN 1 AND 200
      AND "client_signed_at" IS NOT NULL
      AND "client_signature_file_id" IS NOT NULL
    )
  );
