# Invoicing

Business overview of invoices, credit/debit notes, PDF, email, and batch
(Tasks 15–16 / Phases 6–7).

## Who can invoice

| Role | Access |
|---|---|
| ADMIN / OFFICE | Full: list, drafts, issue, PDF, email, credit/debit notes, batch; also `POST /api/visits/:id/issue-invoice` for any visit |
| FIELD | **No** `/invoices*` nav. Narrow path only: `POST /api/visits/:id/issue-invoice` for a visit they recorded (`created_by`) on an in-area site. Creates + issues in one transaction (no draft UI). |

Payments stay available to FIELD. Office can still issue on behalf of a FIELD user; both paths share the same invoice model / counter / immutability trigger.

## Document family

| `document_type` | Meaning |
|---|---|
| `INVOICE` | Ordinary invoice (draft → issued → optionally cancelled by credit note) |
| `CREDIT_NOTE` | New issued document that credits (part of) an issued invoice; a **full** credit cancels the original |
| `DEBIT_NOTE` | New issued document that adds a charge; original stays `ISSUED` |

All three share **one gapless number series** (`invoice_counters`).

## Lifecycle

1. **Draft** — editable lines; number empty (`Чернова`). Empty drafts allowed. `billing_month` required.
2. **Issue** — ≥1 line; next number; freezes client snapshot (incl. email/phone); immutable afterwards.
3. **Credit note** — new `ISSUED` document with `references_invoice_id` + required reason (≥3 chars). **Partial** credits (gross < original) leave the original `ISSUED`; a **full-amount** credit (gross = original gross) makes the same-tx trigger set it to `CANCELLED_BY_CREDIT_NOTE`. Several credit notes per invoice are allowed while their cumulative gross ≤ the original (see *Credit notes (partial / full)*).
4. **Debit note** — new `ISSUED` document; original stays `ISSUED`. Reason optional.
5. **Visits** — a visit may appear on at most one invoice.

### Status transitions (shared model + DB)

| From | To | Allowed when |
|---|---|---|
| `DRAFT` | `ISSUED` | Issue path |
| `ISSUED` | `CANCELLED_BY_CREDIT_NOTE` | A **full-amount** credit note row exists (same tx); only `status` + `updated_at` change |
| anything else | — | Rejected (`23P02` / model test) |

### Immutability exceptions (operational columns)

On `ISSUED` / `CANCELLED_BY_CREDIT_NOTE`, only these columns may change freely:

- `email_sent_at`
- `email_last_error`
- `updated_at`

Legal/financial/snapshot columns never change after issue.

## PDF

- Rendered **only** from the issued snapshot + frozen `invoice_lines` (never live client/visit/subscription).
- `GET /api/invoices/:id/pdf?copy=0|1` — original vs copy are byte-identical except the fixed `ОРИГИНАЛ` / `КОПИЕ` stamp.
- Drafts → 404. PDFs are **not** stored on disk; regenerated on every GET/send.
- Supplier block comes from the singleton `company_profile` (Settings → Фирма, ADMIN). Issue is refused with 422 `COMPANY_PROFILE_NOT_SET` while the migration placeholder is unchanged (see *Company profile*). The old hardcoded `SUPPLIER` constant is gone from PDFs.
- 0% VAT lines print their legal basis (`vat_basis`).

## Email

- Always **queued** (`invoice-email` BullMQ queue). Route returns **202** `{ jobId }`.
- Deterministic job id `invoice_email_<invoiceId>_<attempt>` prevents duplicate sends.
- Worker renders PDF from snapshot, attaches, sends via client SMTP.
- Failures retry with existing exponential backoff; final failure sets `email_last_error`.
- History in `email_events` (`GET …/email-events`).

## Batch invoicing

- `POST /api/invoices/batch` `{ month: YYYY-MM, areaId?, dryRun? }` → creates **DRAFT** invoices (never issues).
- One draft per ACTIVE site with a current subscription; auto-line from subscription rate/services. If `rate_includes_vat` the rate is the **gross**: unit price = net (`rate / 1.20`, half-up), VAT = gross − net, invoice gross = rate (90.00 incl. 20% → 75.00 + 15.00 = 90.00). Otherwise the rate is net and VAT is added (90.00 excl. → 90.00 + 18.00 = 108.00).
- Idempotent by `(site_id, billing_month)` (partial unique).
- A site with **Без фактура** (`sites.exclude_from_invoicing`, off by default) is skipped. The batch reports it in `dueSkipped` with reason `NOT_INVOICED`. Other sites of the same client are invoiced. Its treatments are not offered on the invoice form or via `POST /api/visits/:id/issue-invoice` (409 `SITE_EXCLUDED_FROM_INVOICING`). Recording a treatment, a service report, or a payment is unchanged.
- `POST /api/invoices/batch/issue` issues selected drafts **each in its own transaction**; partial failure does **not** roll back successes.

## Lines and VAT

- Per-line HALF_UP; invoice totals = sum of lines (`@ddcrm/shared` BigInt helpers).
- PDF shows **stored** invoice totals (authoritative snapshot).
- **0% VAT needs a legal basis.** `invoice_lines.vat_basis` (≥ 3 chars) is optional on a draft (the DB CHECK allows NULL for 0%) but **required at issue**: 409 `VAT_BASIS_REQUIRED` with `details.lineNos`. Non-zero VAT lines never carry a basis. Credit/debit notes inherit the original's 0% basis when none is given.

## Credit notes (partial / full)

- `POST /api/invoices/:id/credit-note` — body lines + reason (+ UI-only `isFullCancellation` flag, ignored by the API).
- **Cap (chosen semantics):** **Σ payments + Σ credit notes ≤ original gross.** Equivalently, a new credit may not exceed current outstanding when debit notes are absent (`gross − payments − prior credits`). Debit notes do **not** raise the credit ceiling. Else **409 `CREDIT_NOTE_EXCEEDS_ORIGINAL`** (API pre-check + DB trigger `23P07`). The cap is reported before the per-line cap, so over-crediting returns 409 rather than a validation error. `CREDIT_NOTE_ALREADY_EXISTS` is retired.
- **Partial** credit → original stays `ISSUED`, invoice detail lists `creditNotes[]` and outstanding drops.
- **Full** credit (gross equals original gross) → original becomes `CANCELLED_BY_CREDIT_NOTE`; payments are then rejected (409 `INVOICE_NOT_ISSUED`). A full-gross credit is only possible when no payments have been recorded yet (otherwise the outstanding cap blocks it).
- Outstanding cannot go negative via the credit path: after `144` gross → `120` paid → credit `24`, a second credit `24` is **409**.
- UI: the credit-note page confirms full vs partial with different copy; a full credit warns the invoice will be cancelled.

## Outstanding V2

`outstanding = gross − Σ payments − Σ credit notes + Σ debit notes` (`computeOutstandingV2`, shared) — one calculation for invoice detail, payments list, `/api/invoices/outstanding` and the Outstanding report (rows with outstanding ≤ 0 are dropped from the report).

## Company profile

Singleton `company_profile` row (`id = 'default'`). ADMIN edits it in Settings → Фирма (`GET`/`PATCH /api/company-profile`). Fields: legal name, ЕИК, VAT number (optional), registered address, МОЛ, IBAN, bank. Until changed from the placeholder, issuing returns **422 `COMPANY_PROFILE_NOT_SET`**. Test helper: `apps/api/test/helpers/company-profile.ts` (`configureCompanyProfile`, `REAL_SUPPLIER`). Seeds set realistic values (`seed-dev-sites.ts`, `seed-e2e-users.ts`). QA reset does **not** touch it (`docs/QA_RESET.md`).

## Deliberately NOT modelled (P7)

- Payments / outstanding balances / cash ledger → **P8**
- НАП / e-invoicing → out of scope
- Multiple numbering series → out of scope (one series by decision)
- Storing PDFs on disk
- Synchronous PDF on JSON routes
- FIELD invoice access

## Task 23 — batch due months, visits, debit notes, issue data

### Batch only bills due months (D3)

`isDueMonth(startDate, frequency, asOfMonth, endDate)` (`@ddcrm/shared`): the due months are `month(start_date) + k·n` for `n ≥ 0`, inside `[start, end]`. The subscription's **start month** is the anchor, not the calendar quarter.

| Frequency | k (months) | Due months (start 2026-02-01) | Notes |
|---|---|---|---|
| `MONTHLY` | 1 | every month from 2026-02 | |
| `EVERY_2_MONTHS` | 2 | 02, 04, 06, 08, 10, 12 | |
| `QUARTERLY` | 3 | 02, 05, 08, 11 (a start in March gives 03, 06, 09, 12) | mid-year start is legal |
| `ON_DEMAND` | — | never | never auto-billed |

Before `start_date` and after `end_date` nothing is due. `POST /api/invoices/batch` (preview and create) returns `dueSkipped: [{ siteId, siteName, clientName, reason }]` with `reason` `NOT_DUE` (frequency says no), `NO_ACTIVE_SUBSCRIPTION`, or `NOT_INVOICED` (the site is marked Без фактура); `skipped` counts them. The drawer shows «Месецът не е дължим» / «Няма активен абонамент» / «Без фактура». `createdItems` carries `{ invoiceId, siteId, clientName, siteName }` (the UI never prints raw ids outside the collapsed technical block).

### Subscription invoice vs visits (D4, Q28)

A batch draft has **exactly one line: the subscription** (`Абонамент YYYY-MM …`, rate from the subscription). Visits are **not** billable lines (no `+50.00` per visit). Instead every `ACTIVE` visit of the site inside the billing month that is not yet on any invoice is linked through `invoice_visit` (unique on `visit_id`): cancelled visits, other months and visits already on an `ISSUED` invoice are never linked or moved.

**Q28 status: open** (client has not confirmed whether per-visit extras must ever be billed on top of the subscription). Implemented default = subscription-only + visit links, which is what the QA defect asked for. No formula change; per-visit billing would be a separate, explicit line type.

### Debit note is its own outstanding row (D7)

`computeOutstandingV2` is **unchanged** (`gross − Σ payments − Σ credit notes + Σ debit notes`) and still defines the client total. What changed is the **row shape** of `/api/invoices/outstanding` and the Outstanding report/payments list:

- **Invoice row** — `documentType: INVOICE`, `debitNotesTotal: "0.00"`, outstanding = `gross − payments − credits`.
- **Debit-note row** — `documentType: DEBIT_NOTE`, `referencesInvoiceId`, its own `due_date`, number and classification, outstanding = its own gross.

So a 6.00 debit note on a 120.00 invoice shows **two rows (120.00 and 6.00)**; their sum is the client outstanding (`clientOutstanding`, shared) and the debit note is never counted twice. Credit-note cap rules (Task 22) are unchanged.

### Issue requires client data (D9)

`POST /api/invoices/:id/issue` returns **422 `CLIENT_ISSUE_DATA_INCOMPLETE`** with `details.missing` (snake_case, subset of `legal_name`, `eik`, `registered_address`, `mol`) when the client lacks them (`issueDataComplete`, shared; `mol` = `legal_representative`). The transaction rolls back: the draft stays numberless and **no invoice number is burned**. Fill the client card and issue again. The UI shows «Липсват данни на клиента за издаване на фактура…».

### Site / area snapshot on the invoice (D29)

Manual invoices accept an optional `siteId` (must belong to the invoice's client, else 404). `invoices.site_id` and the new `invoices.area_id` are written at creation from the site (batch sets both). Revenue by site / area groups on this **snapshot**; documents without a site fall into the «—» group. See `DATABASE.md` (Task 23).

## Task 24 notes

- VAT rates are 0 / 9 / 20 only (422 `INVALID_VAT_RATE`). The PDF prints «Дата на падеж» as `dd.mm.yyyy` and the payment method.
- `GET /api/invoices` filters: `clientId`, `status`, `type` (document type), `from`, `to`. Debit/credit rows are tagged in the list; the issued view collapses qty/unit/VAT below ~1000px.

## Task 24 notes

- VAT rates are 0 / 9 / 20 only (422 `INVALID_VAT_RATE`). The PDF prints «Дата на падеж» as `dd.mm.yyyy` and the payment method.
- `GET /api/invoices` filters: `clientId`, `status`, `type` (document type), `from`, `to`. Debit/credit rows are tagged in the list; the issued view collapses qty/unit/VAT below ~1000px.

## Offline draft invoices (Task 34)

An invoice created offline shows a device-only `DRAFT-<uuid>` number; nothing is
stored until sync, when `POST /api/visits/:id/issue-invoice` (with
`clientMutationId`) takes the next number from the counter. PDF and e-mail
refuse invoices whose number is empty or starts with `DRAFT-`. See
[OFFLINE.md](OFFLINE.md).
