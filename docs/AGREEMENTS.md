# Agreements — Task 19

## Model

One row per **signing**. Renewal creates a **new** row with `previous_agreement_id` pointing at the previous signing; dates shift (+1 year by default), same `contract_value` and `service_type`. Partial unique on `previous_agreement_id` enforces **one renewal per signing** (a chain, not a tree).

## Status

Stored: `ACTIVE | EXPIRED | TERMINATED | RENEWED`.

Computed display (`agreementStatus` helper): `TERMINATED` / `RENEWED` win (business decision); otherwise calendar `expires_at < asOf` → `EXPIRED`, else `ACTIVE`.

## Freeze

Once renewed (or not ACTIVE), the previous row is **frozen** — PATCH rejected (`AGREEMENT_FROZEN`). Second renew → `AGREEMENT_ALREADY_RENEWED` (409).

## Expiry queries

`GET /api/agreements/expiring?days=30` for Phase 11 notifications. No emails/bell in P10.

## Service type (Task 23 / D24)

`agreements.service_type` is its own enum **`AgreementServiceType`** = `SMS | FOOD_SAMPLING | OTHER` — no longer the pest-control `ServiceType` of visits/subscriptions (QA found «Дезинфекция» etc. on agreements was meaningless). Create/update/list filter (`GET /api/agreements?serviceType=`) accept only these values; any old value is **400 `VALIDATION_FAILED`**.

| Value | Bulgarian label |
|---|---|
| `SMS` | СЖП |
| `FOOD_SAMPLING` | Вземане на проби от храна |
| `OTHER` | Друго |

Translations live in `apps/web/src/i18n/locales/{bg,en}/agreements.json` (`serviceType.*`); the agreements list has a «Вид услуга» filter.

### Migration mapping (`20261202090000_task23_qa_highs`)

| Old `ServiceType` | New `AgreementServiceType` |
|---|---|
| `INSECT_CONTROL`, `RODENT_CONTROL`, `DISINFECTION` | `SMS` |
| `OTHER` | `OTHER` |
| anything else | `SMS` |

`FOOD_SAMPLING` has no source value — it only exists for new rows. The column is swapped through a temporary `service_type_new` column (add → map → NOT NULL → drop old → rename).
