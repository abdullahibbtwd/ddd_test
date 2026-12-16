-- Task 32: myPOS online payment links.
-- One row per generated link. The myPOS webhook marks the row paid and records
-- the CARD payment it created; mypos_trnref (IPC_Trnref) makes webhook retries
-- idempotent.

CREATE TABLE "payment_links" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "order_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_at" TIMESTAMPTZ,
    "payment_id" UUID,
    "mypos_trnref" TEXT,

    CONSTRAINT "payment_links_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_links_amount_positive_chk" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "payment_links_payment_id_key" ON "payment_links"("payment_id");
CREATE UNIQUE INDEX "payment_links_mypos_trnref_key" ON "payment_links"("mypos_trnref");
CREATE INDEX "payment_links_invoice_created_idx" ON "payment_links"("invoice_id", "created_at" DESC);

ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

SELECT audit_attach('payment_links', ARRAY[]::text[], ARRAY[]::text[]);
