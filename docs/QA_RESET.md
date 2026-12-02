# QA environment reset

Script: `apps/api/scripts/reset-qa-environment.ts` (next to the other seed/evidence scripts).

Before running the QA reset: `pnpm db:deploy` (applies `20261203120000_task24_cash_handover_reversals`).

```bash
pnpm qa:reset                 # from the repo root (uses DATABASE_URL from .env)
pnpm qa:reset --clear-audit   # additionally clears audit_log rows of the last 30 days
# equivalent:
pnpm --filter @ddcrm/api exec tsx scripts/reset-qa-environment.ts [--clear-audit]
```

## What it does

1. **Refuses to run when `NODE_ENV === "production"`** (checked before and after `.env` is loaded; exit code 1).
2. Selects test rows whose identifier begins with **`QA`** or **`E2E-`** (case-sensitive regex `^(QA|E2E-)`):

   | Table | Identifier column |
   |---|---|
   | `clients`, `sites`, `products` | `name` |
   | `invoices` | `client_legal_name` or `notes` (plus every invoice of a QA client/site and the credit/debit notes of a QA invoice) |
   | `visits`, `cash_handovers` | `notes` |

   Everything that hangs off those rows is removed with them, children first (FK `RESTRICT`, no cascades):
   `email_events` → `notifications` → `payments` → `cash_handovers` → `invoice_visit` → `invoice_lines` → credit/debit notes → `invoices` → `visit_products` → `monitoring_point_checks` → `visit_employees` → `visits` → `monitoring_points` → `food_sample_records` → `food_sampling_schedules` → `health_certificates` → `client_employees` → `agreements` (renewals first) → `subscriptions` → `sites` → `clients` → `products` → orphaned `stored_files`.
3. **Never deletes** `users`, `areas`, `site_types` or `company_profile` (so the configured supplier survives a reset).
4. **Invoice counter:** clears QA/E2E issued documents and sets `invoice_counters.next_value = 1`. Safety exception: if non-test numbered invoices remain, `next_value` is set to `max(number) + 1` instead (printed in the summary) so numbers can never collide.
5. **Audit:** `audit_log` is untouched unless `--clear-audit` is passed; then only rows from the **last 30 days** are deleted.
6. Prints a per-table deleted-row summary.

## Mechanics / safety

- Single transaction; any error rolls back everything.
- Immutability/audit/guard triggers (`DISABLE TRIGGER USER` on the touched tables) are suspended inside that transaction and re-enabled before commit; because of this the cleanup itself writes **no** audit rows. Requires the DB role to own the tables (the normal migration/dev user does).
- Prints the DB target (`host:port/db`, never the password) before running.
- Do not point it at a database that holds real data under names starting with `QA`/`E2E-`.

## Typical QA loop

```bash
pnpm qa:reset --clear-audit
pnpm --filter @ddcrm/api exec tsx scripts/seed-e2e-users.ts   # re-creates E2E fixtures (incl. Task 22 invoices 9100–9106)
```

Note: `seed-e2e-users.ts` names its fixtures `E2E …` / uses `__e2e_*__` note tags (no hyphen), so they are **not** matched by the reset and are re-seeded idempotently instead. Name manual QA records `QA …` or `E2E-…` to have them cleaned up.

After a reset the company profile is still configured. To exercise the *placeholder* path (`COMPANY_PROFILE_NOT_SET`) restore the migration placeholder manually:

```sql
UPDATE company_profile SET legal_name = 'Настройте фирмените данни', eik = '000000000' WHERE id = 'default';
```
