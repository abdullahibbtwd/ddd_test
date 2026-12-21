# Payments (Phase 8)

Business model for office readers. Technical details: [DATABASE.md](./DATABASE.md), [QUEUES.md](./QUEUES.md), [PERMISSIONS.md](./PERMISSIONS.md).

## Payment model

- Payments are **additive rows**. There is no stored balance column on the invoice.
- Outstanding = `gross_amount − Σ payments` (computed in SQL / shared helpers).
- Partial payments = multiple rows. Paying exactly the outstanding closes to zero.
- Overpayments are **rejected** (`PAYMENT_EXCEEDS_OUTSTANDING`). A future credit-balance feature would be separate — not in Phase 8.
- **Paid is not a status.** Invoice status stays `ISSUED`. “Платена” is a computed classification when outstanding is zero. This keeps issued financial columns immutable.
- Methods: `CASH` | `BANK_TRANSFER` | `CARD`. Only CASH has `collected_by_user_id` (required).
- Payments are **INSERT-only** (no UPDATE/DELETE). Mistakes are handled manually in the office for now.

## Cash handovers

- Separate `cash_handovers` table — not a flag on payments.
- Employee outstanding cash = Σ CASH payments collected by them − Σ handovers.
- A handover **cannot exceed** the employee's cash balance. The API rejects it with 422 `CASH_HANDOVER_EXCEEDS_BALANCE`.

## Due date and overdue

- `due_date` is set when the invoice is issued (`issued date + 30` days, Sofia calendar). Drafts have `NULL`.
- Credit/debit notes inherit the original’s due date.
- Overdue = status `ISSUED`, outstanding > 0, `due_date < today` (Sofia).
- Unpaid current = issued, outstanding > 0, not overdue.

## Reminders

- Queued emails via BullMQ queue `payment-reminder` (not the in-app notification bell — that is Phase 11).
- Overdue invoices can be reminded without confirmation. Unpaid-current requires `force: true`.
- History lives in `email_events` with `kind = REMINDER`.

## FIELD payments

- FIELD records CASH against a visit they created, only when that visit already has an invoice (`POST /api/visits/:visitId/payments`).
- FIELD sees only their own cash ledger. They cannot open `/payments` (outstanding report) or hand over cash.

## Deliberately not modelled in Phase 8

| Gap | Intended future |
|---|---|
| Payment reversals / refunds | Reversal row referencing the original payment (P13 polish) |
| Prepayment before invoice | Tracker **Q20** — assume always against an issued invoice for now |
| Fiscal receipts / device | Out of scope until client confirms |
| НАП / e-invoicing / accounting sync | Later phases |
| In-app notification bell | Phase 11 |

## Pay before invoice (D10 / Q27) — status: open, not implemented

QA asked that a payment may be recorded **before** the invoice exists (prepayment / advance). **Q27 is open**: the client has not confirmed it, and Task 23 deliberately makes **no code change**.

- Today every payment is against an `ISSUED` invoice (`POST /api/invoices/:id/payments`; drafts → 409). `computeOutstandingV2` and the outstanding rows are untouched.
- Workaround for the office: create and issue the invoice first, then record the payment. A FIELD cash payment needs a visit that already has an invoice.
- If confirmed, the design would be a separate **advance/prepayment** record (client-level, unallocated) that is applied to an invoice at issue time — not a nullable `invoice_id` on `payments`, which would break the per-invoice outstanding and the DB guards. Same open item as tracker **Q20** above.

## Cash handover reversal (Task 24, D27 / Q30)

`cash_handover_reversals` holds at most one row per handover (unique `handover_id`). Amount > 0 and ≤ the original handover, reason ≥ 3 chars. `POST /api/cash-handovers/:id/reverse` (OFFICE/ADMIN). The cash ledger returns `days[].entries[]` with `kind` `HANDOVER|REVERSAL`; the reversal amount is negative and carries `relatedHandoverId` and `reason`. Net handed over = arithmetic sum. **Q30 open:** confirm with the client that “at most one reversal per handover, amount may be less than original” is the right model; if they want multiple partial reversals instead, reopen.

## Card payments via myPOS (Task 32)

An ISSUED invoice can be collected online: the customer opens a public pay page (link shared by staff, or a default-on «Pay online» button in the invoice e-mail) and pays by card; the webhook records a normal `CARD` payment (attributed to the user who generated the link, audit actor `webhook:mypos`). See [MYPOS.md](./MYPOS.md).

## Offline cash (Task 34)

Field cash payments can be recorded offline and are replayed through
`POST /api/visits/:id/payments` with a `clientMutationId` (retry → 200, same
payment). Card payments (myPOS) are online-only. See [OFFLINE.md](OFFLINE.md).
