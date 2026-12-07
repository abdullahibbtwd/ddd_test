# Database conventions

## Primary keys

- Use UUID v7 primary keys.
- Generate IDs in the application (not in Postgres defaults).
- Column type: `UUID`.
- Column name: `id`.

## Timestamps

- `created_at` and `updated_at` are required on every **business** table.
- Type: `TIMESTAMPTZ`.
- Store and compare values in UTC.
- Exception: `auth_sessions` is append-only (rotation/revocation columns) and has `created_at` only — no `updated_at`.

## Money

- Use `NUMERIC(12, 2)` for monetary amounts.
- Do not use floating-point types for money.

## Naming

- Tables and columns use `snake_case`.
- Prisma models may use PascalCase / camelCase mapped with `@@map` / `@map`.

## Soft deletes

- Do not use physical deletes for business rows.
- Add `deleted_at TIMESTAMPTZ NULL` and filter it out in queries.
- Prefer unique constraints that account for `deleted_at` when needed.

## Extensions

The first migration enables:

- `pg_trgm` — trigram similarity / fuzzy search (including Cyrillic)
- `unaccent` — accent-insensitive matching
- `pgcrypto` — cryptographic helpers

Later migrations may add:

- `btree_gist` — GiST support for scalar equality combined with range operators (used by subscription non-overlap)

## Exclusion constraints (non-overlapping ranges)

Pattern used by `subscriptions`: one open interval per site at a time.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_site_daterange_excl
  EXCLUDE USING gist (
    site_id WITH =,
    daterange(start_date, end_date, '[]') WITH &&
  );
```

- Inclusive bounds (`'[]'`): ending on day D and starting on D+1 do **not** overlap.
- A null `end_date` makes the range open-ended (unbounded upper).
- Violation SQLSTATE `23P01` is mapped in the API to `SUBSCRIPTION_OVERLAP`.

## Audit log

`audit_log` is append-only (triggers reject UPDATE / DELETE / TRUNCATE). Row
changes on attached tables are captured by `audit_row_change()`; register with
`audit_attach(table, masked[], ignored[])`. Actor identity comes from
transaction-local `app.*` settings — see [AUDIT.md](./AUDIT.md).

## Raw SQL migrations

Use Prisma migrate for schema changes. For triggers, check constraints, partial indexes, or extension-specific indexes, add raw SQL in the migration file.

Example workflow:

```bash
pnpm db:migrate --name add_example_trigger
```

Then edit the generated SQL under `apps/api/prisma/migrations/<timestamp>_add_example_trigger/migration.sql`:

```sql
-- Example: keep updated_at current
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_example_set_updated_at
BEFORE UPDATE ON example
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- Example: soft-delete-aware uniqueness
CREATE UNIQUE INDEX example_email_active_uidx
ON example (email)
WHERE deleted_at IS NULL;
```

## Idempotency via unique key (visits)

Pattern: unique index on `(created_by, client_mutation_id)`. The API catches
unique violations (and pre-checks) and either returns the existing row (**200**)
when the business fields match, or **409**
`IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY` when they differ. No application-
level cache.

## Trigger-enforced visit rules

- **Subscription window** — `BEFORE INSERT/UPDATE` on `visits`: if
  `subscription_id` is set, `visit_date` must fall in that subscription’s
  `[start_date, end_date]` (null end = open).
- **Exactly one LEAD** — deferred constraint triggers on `visit_employees`
  (and after visit insert) require ≥ 1 employee and exactly one `LEAD` per
  visit by end of transaction.
- **No future visit_date** — CHECK:
  `visit_date <= (created_at AT TIME ZONE 'Europe/Sofia')::date`.
- **Cancel consistency** — CHECK tying `status` to the three cancel columns.

Deploy migrations in non-dev environments with:

```bash
pnpm db:deploy
```

## Task 14 (This Month)

**No schema change.** List, summary, and calendar are read-only queries over
existing `sites`, `subscriptions`, `visits`, and `visit_employees`.

## Task 15 (Invoices)

### Counter

`invoice_counters` is a singleton row (`id = 'default'`, `next_value >= 1`). Issue
takes `SELECT … FOR UPDATE`, uses the current value as the invoice number, then
writes `next_value + 1`. This is **not** a Postgres `SEQUENCE` — locking the row
keeps numbering gapless under concurrency.

### Immutability (trigger-before-audit)

`BEFORE UPDATE OR DELETE` on `invoices` and `invoice_lines` raises SQLSTATE
`23P02` when the parent invoice is `ISSUED`. Because the trigger is **BEFORE**,
a blocked mutation never fires the AFTER `audit_row_change` triggers → **zero**
audit rows for rejected writes. The API maps `23P02` → `INVOICE_IMMUTABLE`.

### Visit link uniqueness

`invoice_visit.visit_id` is globally `UNIQUE` — a visit belongs to at most one
invoice. Own UUID PK so `audit_attach` has a stable entity id.

## Task 16 (Invoice documents)

### Partial UNIQUE — one credit note per invoice (**dropped in Task 22**)

> Superseded: `invoices_one_credit_note_per_invoice_uidx` is dropped by migration `20261201120000_task22_invoicing_correctness`; cumulative credit-note rules replace it (see *Task 22* below).

```sql
CREATE UNIQUE INDEX invoices_one_credit_note_per_invoice_uidx
  ON invoices (references_invoice_id)
  WHERE document_type = 'CREDIT_NOTE';
```

### Batch idempotency

```sql
CREATE UNIQUE INDEX invoices_site_billing_month_uidx
  ON invoices (site_id, billing_month)
  WHERE document_type = 'INVOICE' AND site_id IS NOT NULL;
```

### Extended immutability

`invoices_reject_issued_mutation` still raises `23P02` for issued mutations, with
explicit allowlists:

1. **Operational columns** (always): `email_sent_at`, `email_last_error`, `updated_at`.
2. **Credit-note cancel**: `ISSUED` → `CANCELLED_BY_CREDIT_NOTE` when a
   `CREDIT_NOTE` row with `references_invoice_id = OLD.id` exists in the same
   transaction; only `status` + `updated_at` may change on that path.

`DELETE` on issued / cancelled-by-credit-note remains forbidden.

### AFTER INSERT credit-note trigger

`invoices_after_insert_credit_note` runs after an `ISSUED` `CREDIT_NOTE` insert and
updates the referenced invoice to `CANCELLED_BY_CREDIT_NOTE`. Ordering: credit note
row is visible to the immutability trigger’s `EXISTS` check before that UPDATE.

### email_events

Append-style delivery log; `UNIQUE (job_id)`; `audit_attach('email_events', …)`.
`kind` is `INVOICE` | `REMINDER` (default `INVOICE`).

## Task 17 (Payments)

### Overpay trigger

`BEFORE INSERT OR UPDATE OR DELETE ON payments`:

- UPDATE/DELETE → SQLSTATE `23P02` (`PAYMENT_IMMUTABLE`)
- INSERT: lock invoice, `Σ existing + NEW.amount > gross_amount` → SQLSTATE `23P03` (`PAYMENT_EXCEEDS_OUTSTANDING`)

API also `SELECT … FOR UPDATE` the invoice before insert so concurrent payments serialize.

### Handover immutability

`cash_handovers` reject UPDATE/DELETE (`23P02` → `HANDOVER_IMMUTABLE`). The API rejects a handover above the employee's cash balance with 422 `CASH_HANDOVER_EXCEEDS_BALANCE`.

### `due_date` vs operational columns

- **Operational** (always editable on issued): `email_sent_at`, `email_last_error`, `updated_at`.
- **`due_date`** is set in the same UPDATE that issues the invoice (DRAFT rows are not gated). After issue it is in the immutability equality lists — not editable. Not an “operational” column.
- Credit/debit notes copy `due_date` from the original at create.

## Task 18 (Products / monitoring / service reports)

### SQLSTATE table (integrity-constraint class, unused codes)

| SQLSTATE | Meaning | API mapping |
|---|---|---|
| `23P01` | Subscription overlap (EXCLUDE) | `SUBSCRIPTION_OVERLAP` |
| `23P02` | Issued invoice / payment / handover immutability | `INVOICE_IMMUTABLE` / `PAYMENT_IMMUTABLE` / `HANDOVER_IMMUTABLE` |
| `23P03` | Payment exceeds outstanding | `PAYMENT_EXCEEDS_OUTSTANDING` |
| `23P04` | Visit child rows frozen (invoice issued) | `VISIT_PRODUCTS_FROZEN` / `POINT_CHECK_FROZEN` |
| `23P05` | Point does not belong to visit site | `POINT_NOT_IN_SITE` |

### Freeze trigger pattern

`BEFORE INSERT OR UPDATE OR DELETE` on `visit_products` and `monitoring_point_checks` looks up the visit’s linked invoice via `invoice_visit`. If status is not `DRAFT` (and a link exists), raise `23P04`. Rejected writes never reach AFTER audit triggers.

### Point-in-site trigger

`BEFORE INSERT OR UPDATE OF point_id, visit_id` on `monitoring_point_checks` requires `monitoring_points.site_id = visits.site_id`, else `23P05`.

### Count-sync trigger

`AFTER INSERT OR UPDATE OR DELETE` on `monitoring_points` recalculates `sites.monitoring_points_count` as the count of **active** points for that site.

### Snapshot-on-issue ordering

`AFTER UPDATE OF status ON invoices`: when an `INVOICE` transitions to `ISSUED`, copy current `visit_products` ⨝ `products` fields into `visits.visit_products_snapshot` for linked visits (only if snapshot is still NULL). Runs inside the issue transaction; touches **visits only**, not invoices (issued immutability unchanged).

### visit_products DELETE

Real DELETE pre-freeze (mistaken link). Contrast with payments (INSERT-only). Soft-archive applies to `products` and `monitoring_points` (`archived` / `active`), not to link/check rows.

### photo_file_id

`monitoring_point_checks.photo_file_id` is nullable FK-ready column, **unused in P9** — reserved for a future photo task without a migration.

## Compliance / GDPR (Task 19)

**No EGN column** on `client_employees` or anywhere else (standing decision).

### Erasure CHECK

`client_employees_erasure_chk`: either not erased, or (`erased_at`, `erased_by`, `erase_reason` ≥ 3 chars, `full_name = '[изтрито]'`, and `job_title` is null or `'[изтрито]'`). Partial anonymization is rejected. API must update all fields in one statement.

### Agreement renewal partial unique

`UNIQUE (previous_agreement_id) WHERE previous_agreement_id IS NOT NULL` — one renewal per signing (chain, not tree).

### Food record → schedule trigger

`AFTER INSERT ON food_sample_records`: when `schedule_id` is set, `food_sampling_schedules.next_due_at := next_due_at + cadence_months`. Trigger is the source of truth; API does not double-update.

### No DELETE

`BEFORE DELETE` reject triggers on `client_employees`, `health_certificates`, `agreements`, `food_sampling_schedules`, `food_sample_records` (SQLSTATE `23P06`). Soft/anonymize/archive only. `audit_attach` registered on all five.

### stored_files

Minimal registry so certificate/result document FKs can point at Task 4 storage keys; erasure nulls FKs then deletes registry + object.

## Notifications (Task 20)

`clients.notify_by_email BOOLEAN NOT NULL DEFAULT false`. No backfill.

### Dedup

Two partial unique indexes, because a client-contact row has a null user id and a system-user row has a null client id. Task 20b adds nullable `due_date_of_this_notification` (set for `FOOD_SCHEDULE_DUE` only) and recreates both indexes with `NULLS NOT DISTINCT` so non-food NULL due dates still collide:

- `UNIQUE (recipient_user_id, kind, entity_type, entity_id, threshold_day, due_date_of_this_notification) NULLS NOT DISTINCT WHERE recipient_user_id IS NOT NULL`
- `UNIQUE (recipient_client_id, kind, entity_type, entity_id, threshold_day, due_date_of_this_notification) NULLS NOT DISTINCT WHERE recipient_client_id IS NOT NULL`

Migration: `20261201100000_notification_due_date_nulls_not_distinct`. The sweep inserts with `ON CONFLICT DO NOTHING` on that partial index (PostgreSQL 15+; this project is 18). `threshold_day >= 0`. A CHECK requires exactly one of the two recipient ids, matching `recipient_type`.

### Immutable content

`notifications` has no `updated_at`. A BEFORE UPDATE trigger rejects any change except `read_at` and `dismissed_at` (SQLSTATE `23P06`). BEFORE DELETE also raises `23P06`. Dismiss sets `dismissed_at`. `audit_attach('notifications')` is registered, so create / read / dismiss write audit rows.

### email_events

`EmailEventKind` gained `NOTIFICATION` in its own migration (a new enum value cannot be used in the same transaction). `invoice_id` is nullable. `notification_id` is a nullable FK to `notifications` (RESTRICT). A CHECK keeps the shapes exclusive: INVOICE and REMINDER require `invoice_id` and a null `notification_id`; NOTIFICATION is the reverse. Index `(notification_id, created_at DESC)`.

### No PII in body_params

`body_params` never contains a person's legal name, an email, a phone, an amount, or an EGN (EGN does not exist anywhere). Allowed keys are site name, dates, invoice number, and system ids (`siteId`, `employeeId`, `entityId`, `thresholdDay`, `serviceType`). The same allowlist is applied before the row is stored and again when the email is rendered.

## Reports (Task 21 / Phase 12)

**No schema changes.** All six reports are read queries against existing tables. Service coverage enforces a 12-month inclusive `from`/`to` cap in shared Zod filters (`REPORT_FILTER_INVALID`). Export row cap is `REPORT_EXPORT_ROW_CAP` (50 000; override via `REPORT_EXPORT_ROW_CAP_OVERRIDE` in tests).

### Expirations UNION (application-level)

`EXPIRATIONS` merges rows from `health_certificates` (by `next_renewal_at`), `agreements` (by `expires_at`), and `food_sampling_schedules` (by `next_due_at`) in the report service — three queries + in-memory merge/sort, not a SQL `UNION`. Indexes already present on those date columns are enough for seed volumes; propose a covering index only if production timing justifies it.

### Index check (not added)

Verified existing indexes cover likely filters (`payments.paid_at` / `collected_by_user_id`, invoice status/due date paths, food `next_due_at`). No silent index migration in P12.

## Task 22 (Invoicing correctness)

Single migration: `20261201120000_task22_invoicing_correctness`.

### `company_profile` (singleton)

- One row, `id TEXT PRIMARY KEY DEFAULT 'default'` with `CHECK (id = 'default')` (`company_profile_id_default_chk`) — a second row is impossible.
- `NOT NULL`: `legal_name`, `eik`, `registered_address`, `mol`, `iban`, `bank_name`, `updated_by` (FK → `users`, RESTRICT). Nullable: `vat_number`, `logo_file_id` (FK → `stored_files`, RESTRICT). `CHECK (length(trim(legal_name)) >= 2)`.
- Audited (`audit_attach`). The migration seeds a **placeholder** row (`legal_name = 'Настройте фирмените данни'`, `eik = '000000000'`) owned by an inactive bootstrap user `00000000-0000-7000-8000-0000000000c1` (`system-company-profile@ddcrm.local`), because fresh databases have no users yet. Issuing an invoice while the placeholder is set returns **422 `COMPANY_PROFILE_NOT_SET`**. Only ADMIN may read/edit it (`GET`/`PATCH /api/company-profile`).
- Replaces the hardcoded `SUPPLIER` constant (`apps/api/src/config/supplier.ts`, now unused).

### `invoice_lines.vat_basis` and its CHECK (relaxed)

`invoice_lines_vat_basis_chk`:

```sql
("vat_rate" <> 0 AND "vat_basis" IS NULL)
OR ("vat_rate" = 0 AND ("vat_basis" IS NULL OR length(trim("vat_basis")) >= 3))
```

- Non-zero VAT rate ⇒ `vat_basis` must be `NULL`.
- 0% VAT ⇒ `vat_basis` **may be NULL** (draft) or a trimmed text of ≥ 3 chars. A strict "0% ⇒ NOT NULL" CHECK was deliberately **not** used: it would make it impossible to save a 0% draft and then see the issue-time rejection. **Issue-time enforcement is in the API: 409 `VAT_BASIS_REQUIRED`** (`details.lineNos`), including credit/debit notes (basis is inherited from the original's 0% line when omitted).
- The migration backfilled existing 0% lines with `чл. 113, ал. 9 ЗДДС (освободена доставка)` so historical issued rows print a basis.

### Cumulative credit notes

- The one-credit-note-per-invoice partial UNIQUE index is **dropped**; several credit notes per invoice are legal as long as **Σ payments + Σ credit-note gross ≤ original gross**.
- `trg_invoices_credit_note_cumulative_guard` (`BEFORE INSERT OR UPDATE`, function `invoices_credit_note_cumulative_guard`) locks the referenced invoice (`FOR UPDATE`), sums existing `CREDIT_NOTE` gross amounts **and** `payments.amount` for that invoice, and raises **SQLSTATE `23P07`** when `payments + existing + NEW.gross_amount > original.gross_amount`. Migration `20261201133000_credit_note_cap_vs_outstanding` replaced the gross-only version. The API also pre-checks and maps both to **409 `CREDIT_NOTE_EXCEEDS_ORIGINAL`**. `CREDIT_NOTE_ALREADY_EXISTS` is no longer raised.
- `trg_invoices_after_insert_credit_note` now cancels the original **only when the credit note’s gross equals the original gross** (full credit): `ISSUED → CANCELLED_BY_CREDIT_NOTE`. A partial credit leaves the original `ISSUED`. Note: two partial credits that *sum* to the full amount do **not** auto-cancel (the original stays `ISSUED` with outstanding computed as 0 − payments; documented behaviour, covered in `invoices-db.spec.ts`).
- `invoices_reject_issued_mutation` allows the manual `ISSUED → CANCELLED_BY_CREDIT_NOTE` transition only if a referencing `CREDIT_NOTE` with `gross_amount = OLD.gross_amount` exists (**full-only cancel**); with only partial credits it still raises `23P02`.
- Outstanding V2 = `gross − Σ payments − Σ credit notes + Σ debit notes` (shared `computeOutstandingV2`) in invoice detail, `/api/invoices/outstanding` and the Outstanding report.
- E2E seed note: `seed-e2e-users.ts` drops/recreates `trg_invoices_after_insert_credit_note` and `trg_invoices_credit_note_cumulative_guard` together with the other invoice triggers when it resets numbers ≥ 101.


## Task 23 (QA highs)

Single migration: `20261202090000_task23_qa_highs`.

### `invoices.site_id` / `area_id` snapshot (D29)

- New nullable `invoices.area_id` (FK → `areas`, RESTRICT) next to the existing `site_id`; both are a **snapshot at creation** (manual invoice with `siteId`, or batch). Moving a site to another area later does not rewrite history. Invoices without a site keep both `NULL` and group under «—» in revenue.
- Indexes: `invoices_site_id_issued_at_idx (site_id, issued_at)` and `invoices_area_id_issued_at_idx (area_id, issued_at)` for revenue by site / by area.
- **Backfill** (inside the migration): `site_id` from `invoice_visit → visits.site_id` (first linked visit by `visit_id`, only `document_type = 'INVOICE'` rows with `site_id IS NULL`), then `area_id` from `sites.area_id` wherever `site_id` is set.
- **Immutability gotcha:** `trg_invoices_reject_issued_mutation` treats `site_id` as an immutable column of ISSUED invoices, so the backfill UPDATE would fail with `23P02` on any database that already has issued invoices linked to visits (it aborted the migration on a populated dev DB). The migration therefore runs `ALTER TABLE invoices DISABLE TRIGGER trg_invoices_reject_issued_mutation` around the two backfill UPDATEs and re-enables it before creating the indexes. Regression test: `apps/api/test/task23-migration-backfill.spec.ts` (control: the same statements fail without the DISABLE). If a database is stuck on the failed migration: `prisma migrate resolve --rolled-back 20261202090000_task23_qa_highs`, then `prisma migrate deploy`.

### `AgreementServiceType` enum (D24)

`CREATE TYPE "AgreementServiceType" AS ENUM ('SMS', 'FOOD_SAMPLING', 'OTHER')`; `agreements.service_type` is converted via a temporary column. Mapping: `INSECT_CONTROL`/`RODENT_CONTROL`/`DISINFECTION` → `SMS`, `OTHER` → `OTHER`, anything else → `SMS`; `FOOD_SAMPLING` is new-only. See `AGREEMENTS.md`.

### Seeds

`seed-dev-sites.ts` (tag `__dev_task23_v1__`): quarterly subscription with a mid-year start, one agreement per `AgreementServiceType`, an invoice with `site_id NULL` and one with site + area. `seed-e2e-users.ts` (tag `__e2e_task23_v1__`, sweep tag `__e2e_task23_sweep_v1__`): dedicated area «Я Task23 E2E Район» (dev seeds skip it so area-scoped batch runs only see their own two sites), due / not-due quarterly sites, visits, invoices 9301–9303 (+ debit note), SMS / FOOD_SAMPLING agreements, and expiry fixtures at the exact 7 / 14-day thresholds.

## Task 24

- `cash_handover_reversals` (migration `20261203120000_task24_cash_handover_reversals`): FK to `cash_handovers` and `users`, CHECK amount > 0 and reason length, UNIQUE `handover_id`, audit trigger attached. `cash_handovers` immutability trigger is unchanged.

## Task 24

- `cash_handover_reversals` (migration `20261203120000_task24_cash_handover_reversals`): FK to `cash_handovers` and `users`, CHECK amount > 0 and reason length, UNIQUE `handover_id`, audit trigger attached. `cash_handovers` immutability trigger is unchanged.
