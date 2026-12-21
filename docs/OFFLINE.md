# Offline mode (Task 34)

Field work can continue without a connection. The PWA records the work in a
queue on the device and replays it against the normal API when the connection
returns. There are no sync-specific endpoints: every queued item is the same
create call the online UI makes, sent with a client UUID so a replay never
creates a second record.

## What works offline

| Operation | Where in the UI | Replayed as |
| --- | --- | --- |
| Visit (site, date, treatment type, employees, notes, amount, amount collected + method) | Visit form → «Запази» | `POST /api/visits` |
| Visit products (product, quantity, unit) | Offline visit page, or the products panel of a synced visit | `POST /api/visits/:id/products` |
| NEOT/POT point checks (point, status) | Offline visit page, or «Проверки» on a synced visit | `POST /api/visits/:id/point-checks/batch` |
| Draft invoice from the visit | Offline visit page, or «Издай фактура» on a synced visit | `POST /api/visits/:id/issue-invoice` |
| Cash payment (amount; collected by = signed-in user) | Offline visit page, or «Добави плащане» in the site's visits tab | `POST /api/visits/:id/payments` |

A visit recorded offline opens at `/visits/new?pending=<queue id>`. That page
shows the visit, lets the user add products, checks, a draft invoice and cash,
and lists the sync steps. It stays reachable from the queue drawer.

## What does not work offline

- **Card payments (myPOS ePOS).** The terminal and the gateway need a live
  connection; there is nothing to queue. The offline visit page says so next to
  the cash form. Take cash, or take the card payment after sync.
- **A real invoice number.** Only the server assigns numbers (see below).
- Client and site edits, subscriptions, reports, invoice lists, settings, and
  every other office screen. They show the usual network error.
- Editing or cancelling a queued item. Discard it in the queue and enter it again.

## The queue

- **Storage:** IndexedDB database `ddcrm-offline`, object store `sync_queue`,
  key `id`. One record per operation:
  `{ id, userId, type, payload, status, error, createdAt, syncedAt?, result? }`.
  `id` is also the `clientMutationId` sent to the server.
- **Types and order:** `visit` → `visit_product` / `point_checks` →
  `draft_invoice` → `cash_payment`. Items of one visit sync strictly in that
  order; a later step waits ("Чака предишна стъпка") until every earlier step of
  the same visit has synced. Different visits do not block each other.
- **Offline visit ids:** products, checks, invoice and cash recorded on an
  offline visit reference it by its queue id (`localVisitId`). When the visit
  syncs, the engine swaps in the server id from the visit's `result`.
- **Statuses:** `pending` → `syncing` → `synced`, or `failed`.
  - No answer from the server (offline, dropped connection), or `401`/`429`:
    the item goes back to `pending` and the run stops. The next run sends it
    again with the same key, and the server returns the record it already made.
  - Any other server error (e.g. `422 CLIENT_ISSUE_DATA_INCOMPLETE`): the item
    is `failed` and keeps the error code and message. It stays failed until the
    user presses «Опитай отново»; the steps after it keep waiting.
  - An item left in `syncing` by a closed tab is replayed on the next run.
- **When it syncs** (no Background Sync API; it is Chromium-only):
  - on the browser `online` event;
  - on app start (shell mount) when the user has pending items and the browser is online;
  - via «Синхронизирай сега» in the queue drawer;
  - right after an item is queued while the browser is online.
  Runs are single-flight; React Query caches are invalidated after a run that synced something.
- **Online but with unsynced work on the visit:** a new product, check,
  invoice or payment for that visit is queued behind it instead of being sent
  directly, so the server always sees the steps in order.
- **Connection drops during a normal save:** the visit form and the visit
  panels queue the request with the key they already sent. If the server had
  received it, the replay returns `200` with the same record.
- **Per user:** items carry `userId`; a shared device only shows and replays
  the signed-in user's items. Signing out does not delete them; they sync the
  next time that user signs in.
- **Clean-up:** synced items stay visible for 24 hours (so the real invoice
  number is shown), then are removed on app start. Discarding an offline visit
  also discards everything recorded on it.

### Header badge and queue drawer

`SyncStatus` in the shell header shows «Офлайн» while there is no connection
and «N чакащи синхронизация» while items wait. It turns red when an item has
failed. Clicking it opens the queue: every item with its status, the
translated server error for failed items, «Опитай отново», «Откажи» and
«Синхронизирай сега».

## Idempotency on the server

Visits already had `clientMutationId` (Task 13, `visits.client_mutation_id`).
Task 34 adds an optional `clientMutationId` (UUID) to:

| Endpoint | Body schema | Kind |
| --- | --- | --- |
| `POST /api/visits/:id/products` | `VisitProductCreateBodySchema` | `VISIT_PRODUCT` |
| `POST /api/visits/:id/point-checks` | `MonitoringPointCheckCreateBodySchema` | `POINT_CHECK` |
| `POST /api/visits/:id/point-checks/batch` | `MonitoringPointCheckBatchBodySchema` | `POINT_CHECK_BATCH` |
| `POST /api/visits/:id/payments` | `PaymentCreateFieldBodySchema` | `VISIT_PAYMENT` |
| `POST /api/visits/:id/issue-invoice` | `IssueVisitInvoiceBodySchema` | `VISIT_INVOICE` |

Keys live in `client_mutations`
(`created_by`, `client_mutation_id`, `kind`, `request_hash`, `entity_id`;
primary key `(created_by, client_mutation_id)`), written in the same
transaction as the record (`apps/api/src/common/client-mutation.ts`).

- First request → **201**. Same key and same body → **200** with the existing
  record (for the invoice: the same id and number; for the batch: the current
  checks of the visit).
- Same key with a different body, kind or visit → **409**
  `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY`.
- The key is checked after the access check and before business rules, so a
  replay still succeeds after the visit was invoiced and its products froze.
- Two concurrent requests with one key: the loser hits the primary key, rolls
  back, and returns the winner's record. A concurrent invoice issue therefore
  uses one number from the counter.
- Without a key the endpoints behave exactly as before.

## Invoice numbers

An invoice created offline is shown as `DRAFT-<uuid>`; the uuid is the queue
item id and therefore the `clientMutationId` of the issue request. Print and
e-mail are disabled while that number is shown. On sync the queue calls the
existing `POST /api/visits/:id/issue-invoice`, which creates and issues the
invoice in one transaction and takes the next number from the locked counter
(see [INVOICING.md](INVOICING.md)). The UI then shows the real 10-digit number
and enables print and e-mail.

The `DRAFT-` number exists **only on the device**. Nothing is written to
`invoices` until sync, so the server never stores or prints a provisional
number. This differs from the original design (a server row numbered `DRAFT-…`
that `POST /api/invoices/:id/issue` renumbers): the device cannot create
server rows while offline, and the visit route already assigns the number
atomically, so a second renumbering path is not needed. As a safety net,
`GET /api/invoices/:id/pdf` and `POST /api/invoices/:id/email` refuse any
invoice whose number is empty or starts with `DRAFT-`
(`isProvisionalInvoiceNumber` in `@ddcrm/shared`).

Consequences:

- The invoice date is the **sync date**, not the day the work was done.
- The rules of the online route still apply at sync and surface as a failed
  item: one FIELD invoice per site and month (`SITE_ALREADY_INVOICED_FOR_MONTH`),
  complete client data (`CLIENT_ISSUE_DATA_INCOMPLETE`), site excluded from
  invoicing (`SITE_EXCLUDED_FROM_INVOICING`). Fix the cause and retry the item.
- Cash needs an invoice. Offline, «Добави плащане в брой» is enabled once a
  draft invoice is queued; the payment syncs after the invoice.

## Other limitations

- **Pickers come from memory.** Products (first 100 non-archived, by name) and
  the site's active monitoring points are loaded when a visit form or visit
  panel opens online, and kept for the browser session. Open the site's visit
  form before losing coverage. After a full reload without network, the app
  shell loads from the service worker but the pickers are empty.
- **The visit date window still applies at sync.** FIELD may record visits up
  to 7 days back; a visit synced later than that fails with
  `VISIT_DATE_OUT_OF_WINDOW`.
- Screens that are not offline-aware (notifications, lists) show the usual
  network error while offline and recover when the connection returns.
- In development the service worker is off, so going offline only works for
  screens whose code is already loaded. The offline visit page is part of the
  `/visits/new` route for this reason.

## Code

| Area | Files |
| --- | --- |
| Queue types, IndexedDB store | `apps/web/src/offline/queue-types.ts`, `queue-store.ts` |
| Sync engine (order, blocking, retries) | `apps/web/src/offline/sync-engine.ts` |
| HTTP replay | `apps/web/src/offline/transport.ts` |
| Queue state, `submitOrQueue`, hooks | `apps/web/src/offline/offline-queue.ts` |
| Auto sync | `apps/web/src/offline/use-auto-sync.ts` (mounted in `routes/_shell.tsx`) |
| Badge + drawer | `apps/web/src/offline/sync-status.tsx` (in `components/app-shell.tsx`) |
| Offline visit page | `apps/web/src/offline/pending-visit-view.tsx` |
| Draft invoice actions | `apps/web/src/offline/provisional-invoice.tsx` |
| Server idempotency | `apps/api/src/common/client-mutation.ts`, migration `20261221100000_task34_client_mutations` |

## Tests

| Test | Covers |
| --- | --- |
| `apps/web/src/offline/__tests__/sync-engine.test.ts` | Sync order and offline-visit id resolution; a failed step blocks its successors and syncs after retry; a lost response is replayed with the same key without a duplicate; 401/429 stay pending; crash recovery; per-user isolation; `submitOrQueue`; discard cascade. |
| `apps/api/test/offline-sync.spec.ts` | Full replay returns 200 with the same ids and no doubled quantities or numbers; replay after products froze; key reuse with another body → 409; concurrent retries create one row / use one invoice number. |
| `apps/web/e2e/offline-sync.spec.ts` | With `context.setOffline(true)`: FIELD records visit + product + checks + draft invoice + cash, comes back online, everything syncs and the invoice gets a real number (checked through the API). ADMIN: print and e-mail disabled while the invoice is `DRAFT-`. A sync rejected by the server shows the error and succeeds on retry after the data is fixed. |
