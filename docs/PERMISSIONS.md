# Permissions (CASL)

## How abilities work

- Shared factory: `defineAbilityFor({ id, role, areaIds? })` in `@ddcrm/shared`.
- Actions: `manage`, `create`, `read`, `update`, `delete`, `quickCreate`, `issue`, `issueForOwnVisit`, `cancelViaCreditNote`, `sendEmail`, `sendReminder`, `batchCreate`, `email`, `sweep`, …
- Subjects (now): `User`, `Area`, `Client`, `Site`, `SiteType`, `Subscription`, `Visit`, `Invoice`, `ServiceReport`, `Scheduling`, `AuditLog`, `Setting`, `Notification`, `CompanyProfile` (plus CASL’s `all`).
- **Invoice scope:** ADMIN/OFFICE see all invoices (no `accessibleInvoiceWhere` yet). FIELD has **no** general Invoice create/issue/read; only `issueForOwnVisit` (Task 25 / R-3.04). FIELD eligibility (both conditions; area still required): `visit.created_by = actor` **or** actor is `LEAD` on `visit_employees`.

## Current matrix (Task 19)

| Subject | ADMIN | OFFICE | FIELD |
|---|---|---|---|
| User, Setting, AuditLog | manage | User: read (employee filter only); Setting/AuditLog: none | none |
| Area | manage | read all | read assigned `areaIds` only |
| Client | manage | manage | read when client has a site in user’s areas (`siteAreaId`); `quickCreate` (sites route only) |
| Site | manage | manage | read + create in assigned areas; **no update/delete** (Q13) |
| SiteType | manage | read | read |
| Subscription | manage | manage | read when the site’s area is in user’s `areaIds` (`siteAreaId`) |
| Visit | manage | manage | create / read / update (cancel) when the site’s area is in `areaIds`; ownership + 7-day / 24-hour windows enforced in the API; **no delete** |
| Scheduling (`scheduling.read`) | manage (via all) | read | read (sites via `accessibleSiteWhere`) |
| Invoice | manage (incl. issue, issueForOwnVisit, cancelViaCreditNote, sendEmail, sendReminder, batchCreate). **ADMIN-only:** PATCH an ISSUED invoice (same number) and POST `/cancel` on ISSUED. Enforced in the API; DB trigger still rejects issued mutations unless the request sets `app.allow_issued_invoice_mutation`. | manage + named issue / issueForOwnVisit / cancelViaCreditNote / sendEmail / sendReminder / batchCreate. Issued invoices stay locked: PATCH → 409 `INVOICE_ALREADY_ISSUED`; cancel ISSUED → 403. Drafts remain editable/cancellable. | **`issueForOwnVisit` only** — `POST /api/visits/:id/issue-invoice` when site in `areaIds` **and** (`visit.created_by = actor` **or** actor is `LEAD` on `visit_employees`) (out-of-area → 404; neither creator nor LEAD → 403 `VISIT_NOT_OWNED`). Covers office-pre-created visits where FIELD is the lead. No create/issue/read/nav. Issued invoices immutable (DB trigger); general invoice routes → 403 `FIELD_INVOICE_FORBIDDEN` |
| ServiceReport | email (any visit) | email (any visit) | email **own visits only** (`POST /api/visits/:id/service-report/email`; ownership in API) |
| Payment | manage | manage | create + read; API scopes to visits they recorded / payments they created |
| CashHandover | manage | manage | **none** |
| Outstanding | manage | read | **none** |
| CashLedger | manage | read | read **self only** (API forces `employeeId = actor`) |
| Product | manage | manage | **read only** (browse register); no create/archive |
| VisitProduct | manage | manage | manage for **own** visits while not frozen (API) |
| MonitoringPoint | manage | manage | **read only**; cannot change site count (site edit) |
| MonitoringPointCheck | manage | manage | manage for **own** visits while not frozen (API) |
| ClientEmployee | manage (incl. erase, export) | create / read / update / export; **no erase** | create / read / update for employees on sites in assigned areas; **no erase, no export** |
| HealthCertificate | manage | manage | create / read / update on sites in assigned areas. `GET /api/sites/:siteId/certified-employees` stays redacted (job title → `[скрито]`). Erase of the employee stays ADMIN |
| Agreement | manage (incl. renew) | manage + renew | create / read / update / renew on sites in assigned areas |
| FoodSchedule | manage | manage | create / read / update on sites in assigned areas |
| FoodRecord | manage | manage | create / read / update on sites in assigned areas |
| Notification | manage (summary counts) | read + update **own** rows only | read + update **own** rows only |
| Report | read (JSON + Excel/PDF export) | read (JSON + Excel/PDF export) | **none** (nav hidden; API 403) |
| CompanyProfile (Task 22) | manage (`GET`/`PATCH /api/company-profile`, Settings → Фирма) | **none** (403) | **none** (403) |

- Own profile read/change stays on `/api/auth/*` via `@AuthenticatedOnly()`, not CASL.
- API lists/get-one apply `accessibleAreaWhere` / `accessibleSiteWhere` / `accessibleClientWhere` / `accessibleSubscriptionWhere` / `accessibleVisitWhere` / `accessibleSchedulingWhere` from `apps/api/src/auth/accessible-where.ts`. Visit/subscription helpers nest `accessibleSiteWhere` on the parent site. Resource reads outside scope return **404** (`NOT_FOUND` or `SITE_OUT_OF_SCOPE`).
- **«Този месец» filter exception:** out-of-scope `areaId` / `employeeId` on `GET /api/scheduling/month` and `/month/days` return an **empty result (200)**, not 404 — the filter is a preference, not a resource. A site appears only if the caller can already see it (`accessibleSchedulingWhere` → `accessibleSiteWhere`).

## API guards (default-deny, two layers)

1. Global `JwtAuthGuard` — requires a valid session unless `@Public()`.
2. Global `PoliciesGuard` — every non-public route needs exactly one of:
   - `@AuthenticatedOnly()` — logged in is enough
   - `@Can(action, subject)` — CASL check

Covered by `apps/api/test/default-deny.spec.ts`.

## Adding a subject and rules

1. Add the subject string to `AppSubject` in `packages/shared/src/ability.ts`.
2. Extend `defineAbilityFor` with role rules (and conditions when needed).
3. Protect API handlers with `@Can('read' | …, 'YourSubject')`.
4. On the web, use `<Can I="read" a="YourSubject">` from `AbilityProvider`.
5. Update this matrix when the phase confirms behaviour.

## Intended permissions (later phases)

| Subject | ADMIN | OFFICE | FIELD |
|---|---|---|---|
| Invoice | manage (done); may edit/cancel issued | manage (done); issued locked | Task 25: `issueForOwnVisit` only; never update/delete issued |
| Report (Phase 12 view/export) | read | read | **none** (service-report PDF stays on Visit) |

## Notifications (Task 20)

- `read Notification` — `GET /api/notifications/me`. SYSTEM_USER rows for the actor only. Dismissed rows are omitted. CLIENT_CONTACT rows are never returned.
- `update Notification` — mark one read (idempotent), dismiss (a second dismiss is 409), mark all unread as read. A row that is not the actor's SYSTEM_USER row is 404, including every CLIENT_CONTACT row. The office cannot mark those read.
- `manage Notification` — `GET /api/notifications/summary`. ADMIN only. Counts by kind and status. No titles, bodies, params, or addresses. OFFICE and FIELD receive 403.
- Error messages are `{ code, message }`. The Bulgarian text does not include ids, names, or emails.

## READ_PII note

Every successful read of `client_employees` or `health_certificates` (including the FIELD redacted site route) writes a `READ_PII` security audit event. Agreements and food sampling do **not**. If the audit write fails, the HTTP read fails with `READ_PII_AUDIT_FAILED`.

## CompanyProfile (Task 22)

**ADMIN only.** The supplier/company identity (legal name, ЕИК, VAT number, address, МОЛ, IBAN, bank) is edited in Settings → Фирма. OFFICE and FIELD get 403 on `/api/company-profile` and do not see the settings screen; they still issue invoices and download PDFs because the API loads the profile server-side (`COMPANY_PROFILE_NOT_SET` 422 while the placeholder is unchanged). Defect test: `apps/api/test/task22-defects.spec.ts` (D5).


## Notification sweep trigger (Task 23)

`POST /api/notifications/sweep` (manual «Изпълни сега», same service as the 07:00 Sofia cron) is **ADMIN only** — guarded by `manage Notification` (the same rule as `GET /api/notifications/summary`) plus an explicit role check that returns **403 `SWEEP_TRIGGER_FORBIDDEN`**. OFFICE and FIELD receive 403 and do not see the panel. The route is listed in `apps/api/test/default-deny-routes.txt` (`POST /api/notifications/sweep [can]`). The CLI (`pnpm notifications:sweep`) is an operator tool with direct DB access and is not an HTTP permission.

## Task 24 additions

- `/visits` (global list): ADMIN, OFFICE, FIELD (FIELD sees only visits in its areas; no area/employee filters).
- Cash reversal (`POST /api/cash-handovers/:id/reverse`): ADMIN, OFFICE.
- Notification sweep with `noEmail`: ADMIN (same as the sweep).

## myPOS Carbon Fiscal (Task 33)

- `POST /api/invoices/:id/epos-payment` — `create Payment`. ADMIN, OFFICE, and FIELD. FIELD may charge only an issued invoice linked to a visit they created or lead, in their areas (`FIELD_INVOICE_FORBIDDEN` / `VISIT_NOT_OWNED` otherwise).
- `GET /api/invoices/:id/epos-payment/status` and `GET /api/mypos/my-terminals` — `read Payment`.
- Terminal registry (`GET|POST|PATCH|DELETE /api/mypos/terminals`, `POST /api/mypos/terminals/sync`) — `manage Payment`, so ADMIN and OFFICE. FIELD receives 403.
- Settings → Терминали myPOS is the only settings page OFFICE can open. Other settings routes stay ADMIN-only.
- `POST /api/mypos/epos-webhook` is public. Authenticity is the HMAC in `X-MyPOS-Signature`.
