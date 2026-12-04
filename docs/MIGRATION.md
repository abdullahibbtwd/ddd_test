# RamboBookV2 data migration (Phase 1)

Import **clients** and **sites** from the AppSheet / RamboBookV2 Excel export.
Visits and invoices are **out of scope** (Phase 3). Phase 2 covers the review queue and bulk subscriptions.

Source workbook in the repo: `RamboBook_firmi_kontakti.xlsx`

| Sheet | Role |
|---|---|
| `Уникални фирми` | Clients (deduped by ЕИК) |
| `Фирми и контакти` | Sites (linked to clients by ЕИК) |

## Never insert without a dry-run

Every import creates an `import_batches` row first (`status = DRY_RUN`) with:

- `stats` — prospective / final counts
- `plan` — JSON payload used by commit
- `import_review_rows` — cleansing / data-quality findings

`COMMIT` only runs against a `DRY_RUN` batch. There is no path that inserts clients/sites without that batch record.

**`MANUAL_REQUIRED` rows are never inserted.** Commit only writes the clean planned clients/sites.

## How to run

### CLI

```bash
# Dry-run against the real export (writes import-review-<batchId>.csv under apps/api/)
pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts \
  --file ../../RamboBook_firmi_kontakti.xlsx --mode dry-run

# Commit a previous dry-run
pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts \
  --mode commit --batch <batch-uuid>

# Or dry-run then commit in one process (still creates the DRY_RUN batch first)
pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts \
  --file ../../RamboBook_firmi_kontakti.xlsx --mode commit

# Undo a committed import (deletes clients/sites tagged with that batch)
pnpm --filter @ddcrm/api exec tsx scripts/import-rambo.ts \
  --mode rollback --batch <batch-uuid>
```

Requires `DATABASE_URL` (same as the API). Actor context is `cli:import-rambo`.

### Admin UI

1. Sign in as **ADMIN**.
2. Open **Настройки → Импорт** (`/settings/import`).
3. Upload the `.xlsx` → dry-run runs automatically.
4. Download the review CSV and inspect `MANUAL_REQUIRED` rows.
5. Click **Confirm Import** to commit.

Only ADMIN can manage this (`CASL` subject `Setting`).

## Committed Phase 1 (2026-12-04)

After wiping seed clients/sites/invoices (e2e **users** kept) and committing the real workbook:

| Metric | Count |
|---|---|
| Clients created | **508** |
| Sites created | **568** |
| Sites skipped at commit (duplicate address within same client in the file) | 10 |
| `MANUAL_REQUIRED` review rows (not inserted) | **204** |
| Invoices | 0 |

Batch id: see `docs/evidence/task-26/commit-report.json`.

Office review CSV (Bulgarian headers, `MANUAL_REQUIRED` only):

[`docs/evidence/task-26/review-required.csv`](./evidence/task-26/review-required.csv)

## Office checklist — resolve the 204 flagged rows

Open `docs/evidence/task-26/review-required.csv` in Excel (UTF-8). Columns are in Bulgarian.

### A. `Липсва ЕИК` (`MISSING_EIK`) — client rows

These firms have no usable 9/13-digit ЕИК, so they were **not** imported.

1. Look up the real ЕИК in Търговския регистър / the client's invoice / contract.
2. In CRM: **Клиенти → Нов клиент** — create the company with that ЕИК, name, address, MOL, phone.
3. Create each related **Обект** under that client (address + район + вид обект from the CSV).
4. Do **not** expect a re-import alone to invent the ЕИК — fix data first, then either create manually or re-run import (existing ЕИК will skip the client and can attach new sites).

### B. `Клиентът не е намерен` (`CLIENT_NOT_FOUND`) — site rows

The site row's ЕИК did not match any imported (or existing) client — usually because the firm was skipped for missing/invalid ЕИК, or the ЕИК cell was empty/garbage.

1. Find the firm name + ЕИК in the CSV.
2. If the client is missing: create it manually (step A).
3. Then **Обекти → Нов обект** on that client with the site address / район / сектор from the CSV.
4. Optional later: after clients exist with correct ЕИКs, re-upload the workbook — dry-run will show those sites as creatable (or `EXISTING_SITE` if you already added them).

### C. `Липсва адрес` (`MISSING_ADDRESS`)

1. Confirm the real object address with the field team / AppSheet note.
2. Create the site manually under the correct client.

### D. After manual fixes

- Prefer **manual create** for the flagged subset — it is safer than a second full commit.
- If you re-run import: dry-run first; commit only creates **new** ЕИКs / new addresses. Already-imported rows are skipped (`EXISTING_CLIENT` / `EXISTING_SITE`).
- Keep the CSV as the office checklist until every `MANUAL_REQUIRED` row is either created or explicitly discarded.

## Data cleansing

| Rule | Behaviour |
|---|---|
| ЕИК | Strip `BG` / non-digits. Clients without a usable 9/13-digit ЕИК are **skipped** (`MISSING_EIK`, `MANUAL_REQUIRED`). |
| VAT | If the source cell was `BG…`, store as `vat_number` when format-valid. |
| Phone | Prefer the phone column; if empty, regex-extract from **Бележка** (`PHONE_EXTRACTED_FROM_NOTES`). Original note is kept on `sites.notes`. |
| Сектор | Map Bulgarian labels (Дюнер, Бар, …) onto seeded `site_types` (Ресторант, Магазин, …). Unknown → `Друго` + `UNMAPPED_SECTOR`. |
| Район | Semicolon-separated values: assign the **first** area, append a note for the rest (`MULTIPLE_AREAS`). Missing → `Неизвестен район`. |
| Link | Sites join clients by normalized ЕИК. |
| Duplicates | Same client + same address in the file → only the first site is inserted at commit. |

Existing clients (same ЕИК) / sites (same client + address) are **skipped** so re-imports are safe. Only **new** rows get `import_batch_id`.

## Rollback

Every inserted client/site stores `import_batch_id`.

- **Service rollback** (`POST /api/import/rambo/:id/rollback` or CLI `--mode rollback`): deletes sites then clients for that batch, sets `status = ROLLED_BACK`, clears `plan`.
- **Hard delete** of the `import_batches` row: a `BEFORE DELETE` trigger deletes sites then clients (needed because `sites.client_id` is `ON DELETE RESTRICT`), then the batch row is removed. Review rows cascade via FK.

`audit_log.import_batch_id` is correlation-only (no FK). Audit rows are append-only and are **not** deleted on rollback.

## Schema

- `import_batches` — id, filename, status (`DRY_RUN` \| `COMMITTED` \| `ROLLED_BACK`), created_at, stats, plan
- `import_review_rows` — batch_id, row_number, entity_type (`CLIENT` \| `SITE`), raw_data, issue, resolution (`AUTO` \| `MANUAL_REQUIRED` \| `RESOLVED`)
- `clients.import_batch_id`, `sites.import_batch_id`, `audit_log.import_batch_id`

## Phase 2 — Subscriptions and Review Queue

### Review Queue (Ръчно въвеждане)

The office clears the **204 `MANUAL_REQUIRED` rows** inside the CRM instead of the CSV checklist above:

1. **Настройки → Импорт** (`/settings/import`) → **Ръчно въвеждане** (shown once a batch is committed or unresolved rows exist; the badge shows how many remain).
2. In the **Неразрешени редове** drawer, click a row to open its resolution form:
   - `Липсва ЕИК` / `Клиентът не е намерен` → pick an existing client, or **Създай като нов клиент** (optional name / ЕИК overrides).
   - Site rows → optionally override **Район** and **Вид обект** (needed for `MULTIPLE_AREAS` / `MISSING_AREA`).
3. Submit — the row is resolved (client and/or site created via `POST /api/import/review/:id/resolve`) and disappears from the queue. When the queue is empty the drawer shows a "done" state.

### Bulk subscriptions (Обекти)

So that **Този месец** ("This Month") has something to generate from, assign rates in bulk:

1. **Обекти** (`/sites`), signed in as **ADMIN**.
2. Tick the checkbox on the sites (header checkbox selects the whole current page).
3. In the floating bar click **Създай абонаменти** → choose frequency (monthly / every 2 months / quarterly), rate, VAT flag, start date (default today), optional end date.
4. Submit (`POST /api/subscriptions/bulk`). The toast reports how many were created plus skipped sites / warnings (e.g. a site that already has an overlapping subscription).

### Not in this phase

**No invoice import yet** — invoices (and visit history) stay in RamboBook until a later migration phase.
