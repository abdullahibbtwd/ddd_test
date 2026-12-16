-- Task 32 (follow-up): public pay page token for invoice e-mails.
-- One unguessable token per invoice; the pay page charges the live outstanding
-- balance and attributes the CARD payment to created_by.

CREATE TABLE "invoice_pay_tokens" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_pay_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "invoice_pay_tokens_invoice_id_key" ON "invoice_pay_tokens"("invoice_id");
CREATE UNIQUE INDEX "invoice_pay_tokens_token_key" ON "invoice_pay_tokens"("token");

ALTER TABLE "invoice_pay_tokens" ADD CONSTRAINT "invoice_pay_tokens_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "invoice_pay_tokens" ADD CONSTRAINT "invoice_pay_tokens_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The token is a bearer secret: never copy it into the audit log.
SELECT audit_attach('invoice_pay_tokens', ARRAY['token']::text[], ARRAY[]::text[]);
