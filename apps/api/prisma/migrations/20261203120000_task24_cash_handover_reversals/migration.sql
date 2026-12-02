-- Task 24 (D27): cash handover reversals.
-- cash_handovers stays INSERT-only (immutability trigger untouched); a mistaken
-- handover is corrected by appending one reversal row (at most one per handover).
-- The ledger shows the original (positive) and the reversal (negative) as
-- separate rows; the net effect is their arithmetic sum.

CREATE TABLE "cash_handover_reversals" (
    "id" UUID NOT NULL,
    "handover_id" UUID NOT NULL,
    "amount" NUMERIC(12, 2) NOT NULL,
    "reason" TEXT NOT NULL,
    "reversed_at" TIMESTAMPTZ NOT NULL,
    "reversed_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "cash_handover_reversals_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cash_handover_reversals_amount_positive_chk" CHECK ("amount" > 0),
    CONSTRAINT "cash_handover_reversals_reason_len_chk" CHECK (char_length("reason") >= 3)
);

ALTER TABLE "cash_handover_reversals" ADD CONSTRAINT "cash_handover_reversals_handover_id_fkey"
  FOREIGN KEY ("handover_id") REFERENCES "cash_handovers"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cash_handover_reversals" ADD CONSTRAINT "cash_handover_reversals_reversed_by_fkey"
  FOREIGN KEY ("reversed_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one reversal per handover.
CREATE UNIQUE INDEX "cash_handover_reversals_handover_uidx"
  ON "cash_handover_reversals" ("handover_id");

CREATE INDEX "cash_handover_reversals_reversed_at_idx"
  ON "cash_handover_reversals" ("reversed_at");

SELECT audit_attach('cash_handover_reversals', ARRAY[]::text[], ARRAY[]::text[]);
