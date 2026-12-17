# Service reports (Phase 9 / Task 18)

Business reader. One report per visit; no separate numbering series in P9.

## What a report contains

One A4 portrait page, the official form **Протокол за ДДД обработка** (Bulgarian labels, empty columns kept).

- Letterhead: company legal name, address, GSM and e-mail (company settings).
- Three blocks: executor (company name, EIK, address, phone), customer (client name, EIK, address, phone), site (name, address, total area).
- Order type: one-off when the visit has no subscription, long-term contract when it does.
- Three service columns — дезинсекция и дезакаризация, дератизация, дезинфекция. A product fills the column of its register `serviceType`. When that is empty, it follows the visit’s treatment type. Several products can fill more than one column on the same page.
- Rows 6–9, 11, 12.1, 12.2, 12.4 and 13 come from the selected product (name, permit, formulation, active substances, quantity used, exposure, ventilation, antidote, recommendations). Other rows stay blank.
- Pest checkboxes are printed unchecked. Signature lines stay blank for a pen signature. The on-screen client signature is not drawn on this PDF.

## Minimum data

Required to generate: **site**, **visit_date**, **treatment_type**, **at least one employee**.

Products and point checks are optional. Missing minimum data → `REPORT_INSUFFICIENT_DATA` (422).

## Snapshot rule

When the visit’s linked invoice is **issued**, product fields are copied into `visits.visit_products_snapshot` (JSONB) inside the issue transaction. The PDF reads the snapshot if present; otherwise live `visit_products` ⨝ `products` (draft / not yet frozen).

There is **no** never-to-be-invoiced confirm path in this model — snapshots only on invoice issue.

## Client signature

Optional. `POST /api/visits/:id/client-signature` stores a PNG plus the representative's name (`client_signed_name`, `client_signed_at`, `client_signature_file_id`). The protocol PDF leaves the client signature line blank for a pen signature; the stored image is not printed on it.

FIELD can sign only their own visits, inside the usual edit window. A cancelled visit cannot be signed. Changing the visit date, treatment type, team, products, or point checks removes the signature so it cannot sit on a report that no longer matches what was signed. Notes and payment fields do not. The PDF itself is still generated on demand and is not stored.

## Email (Task 25)

- `POST /api/visits/:id/service-report/email` — ADMIN/OFFICE any visit; FIELD own visits only.
- Body `{ to? }`: defaults to client billing email; override must be a valid email (`overrideUsed: true` in the 202 response).
- No client email and no override → 422 `NO_RECIPIENT_EMAIL`.
- Missing minimum data → 422 `SERVICE_REPORT_NOT_READY`.
- Enqueues on the **`service-report-email`** queue (new; not invoice-email). Job id: `service_report_email_<visitId>_<attempt>`.
- Worker renders the same PDF template as the download route (not stored), attaches it, writes `email_events` with `kind = SERVICE_REPORT` and `visit_id`.
- Default BullMQ retry (5 attempts, exponential 5s).

## What P9 does not do

- No separate report numbering series
- No photos on the report (or in point checks UI)
- No “report generated” flag / history / versioning table — generating multiple times yields the same PDF for the same frozen data
- PDFs are generated on demand (no disk storage), same rule as Task 16 invoices
