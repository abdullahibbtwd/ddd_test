-- Task 33 / 33b: myPOS Carbon Fiscal ePOS payments and the terminal registry.
-- Terminals are deactivated, never deleted. user_terminals has its own UUID
-- so the audit trigger can record an entity id (same pattern as user_areas).

CREATE TYPE "EposPaymentStatus" AS ENUM ('PENDING', 'SUCCESS', 'DECLINED', 'CANCELLED', 'FAILED');

CREATE TABLE "mypos_terminals" (
    "id" UUID NOT NULL,
    "tid" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "online" BOOLEAN,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,

    CONSTRAINT "mypos_terminals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mypos_terminals_tid_key" ON "mypos_terminals"("tid");

ALTER TABLE "mypos_terminals" ADD CONSTRAINT "mypos_terminals_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "user_terminals" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,

    CONSTRAINT "user_terminals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "user_terminals_user_id_terminal_id_key" ON "user_terminals"("user_id", "terminal_id");
CREATE INDEX "user_terminals_terminal_id_idx" ON "user_terminals"("terminal_id");

ALTER TABLE "user_terminals" ADD CONSTRAINT "user_terminals_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "user_terminals" ADD CONSTRAINT "user_terminals_terminal_id_fkey"
  FOREIGN KEY ("terminal_id") REFERENCES "mypos_terminals"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "epos_payments" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "tid" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "reference" TEXT NOT NULL,
    "epos_payment_id" TEXT,
    "rrn" TEXT,
    "status" "EposPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "payment_id" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ,

    CONSTRAINT "epos_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "epos_payments_amount_positive_chk" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "epos_payments_reference_key" ON "epos_payments"("reference");
CREATE UNIQUE INDEX "epos_payments_epos_payment_id_key" ON "epos_payments"("epos_payment_id");
CREATE UNIQUE INDEX "epos_payments_rrn_key" ON "epos_payments"("rrn");
CREATE UNIQUE INDEX "epos_payments_payment_id_key" ON "epos_payments"("payment_id");
CREATE INDEX "epos_payments_invoice_created_idx" ON "epos_payments"("invoice_id", "created_at" DESC);

-- One in-flight attempt per invoice. A declined attempt frees the slot.
CREATE UNIQUE INDEX "epos_payments_one_pending_idx"
  ON "epos_payments"("invoice_id")
  WHERE "status" = 'PENDING';

ALTER TABLE "epos_payments" ADD CONSTRAINT "epos_payments_invoice_id_fkey"
  FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "epos_payments" ADD CONSTRAINT "epos_payments_terminal_id_fkey"
  FOREIGN KEY ("terminal_id") REFERENCES "mypos_terminals"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "epos_payments" ADD CONSTRAINT "epos_payments_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "epos_payments" ADD CONSTRAINT "epos_payments_payment_id_fkey"
  FOREIGN KEY ("payment_id") REFERENCES "payments"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- `online` flips on every sync; ignore it so the audit log keeps label / assignment changes.
SELECT audit_attach('mypos_terminals', ARRAY[]::text[], ARRAY['online']::text[]);
SELECT audit_attach('user_terminals', ARRAY[]::text[], ARRAY[]::text[]);
SELECT audit_attach('epos_payments', ARRAY[]::text[], ARRAY[]::text[]);
