# Task 28 — User Manual & In-App Help

## Artifacts

- Markdown source: `docs/manual/`
- PDFs: `docs/manual/DDD-CRM-Manual-*.pdf`, `DDD-CRM-CheatSheet-*.pdf` (also copied to `apps/web/public/manual/`)
- Screenshots: `docs/manual/screenshots/`
- In-app Help evidence:
  - `help-admin-1440.png` — ADMIN sees full content + PDF links
  - `help-field-390.png` — FIELD sees only field sections

## Commands

```bash
pnpm seed:demo          # [DEMO] clients + demo@demo.local users
pnpm docs:build         # Markdown → Gotenberg PDFs (Cyrillic fonts)
PW_SCREENSHOTS=1 PW_REUSE=1 pnpm --filter @ddcrm/web exec playwright test e2e/manual-screenshots.spec.ts e2e/help.spec.ts
```

## Tests

- Unit: `apps/web/src/help/__tests__/*`
- E2E: `e2e/help.spec.ts` — FIELD vs ADMIN content gating
