# myPOS online payment links (Task 32, phase 1)

Lets OFFICE / ADMIN collect an **ISSUED invoice by card** through the myPOS hosted checkout. The payment is recorded automatically when myPOS calls our webhook.

**Out of scope (waits for the client's terminal model):** physical terminals, ePOS, Android SDK, refunds / reversals through myPOS.

Business model for payments in general: [PAYMENTS.md](./PAYMENTS.md). Permissions: [PERMISSIONS.md](./PERMISSIONS.md).

## How the flow works

The customer never sees the myPOS form on the CRM invoice page. Staff share a **pay-page link**; the customer opens it and pays.

```
OFFICE ── "Генерирай линк" (or e-mail with "Плати онлайн" button)
     POST /invoices/:id/payment-link  → { payUrl: <APP_URL>/pay/<token>, … }

CUSTOMER (no login)          API                           myPOS
     │ GET /pay/<token>  (web page → GET /api/pay/<token>)     │
     │ ◀── invoice no., client, live outstanding, state        │
     │ click «Плати с карта»                                   │
     │ POST /api/pay/<token>/checkout                          │
     │ ◀── signed form (RSA), INSERT payment_links             │
     │ browser POSTs the form ───────────────────────────────▶ │  customer pays
     │                      POST /api/mypos/webhook (URL_Notify)
     │                      ◀──────────────────────────────── │
     │                      verify signature → CARD payment   │
     │ ◀── 303 /api/pay/<token>/return/ok → /pay/<token>?result=ok (polls until PAID)
OFFICE invoice page polls …/payment-link/status every 5 s → "paid"
```

Key facts:

- **Pay-page link.** myPOS checkout needs a browser `POST` of signed hidden fields, so a URL can't point at myPOS directly. We host a small public page (`/pay/<token>`) that fetches a fresh signed form on every click. The token (`invoice_pay_tokens`, 32 random bytes, base64url, unique per invoice, **masked in the audit log**) is stable: generating again returns the same URL, and it always charges the **live outstanding**. It stops working when the invoice is no longer ISSUED/payable (page shows _paid_ / _unavailable_); unknown tokens return 404.
- **E-mail button.** Sending an invoice by e-mail adds a _«Плати онлайн с карта»_ button (and the amount) by default; the send dialog has a checkbox to turn it off (`includePaymentLink`). The decision is taken when the worker sends: flag on **and** gateway configured **and** ISSUED INVOICE **and** outstanding > 0. A failure to create the link never fails the e-mail (it goes out without the button). The token is created on demand and attributed to the sender.
- **Attribution.** Payments made through the pay page are attributed (`created_by`) to the staff member who generated the link / sent the e-mail.
- **Payment receipt.** When the webhook records a payment, the client gets a «Плащането е получено» e-mail (amount, date, myPOS reference, and either «платена изцяло» or the remaining balance), sent to the invoice's client e-mail. It is queued after the payment is committed with job id `payment-receipt-<IPC_Trnref>`, so myPOS retries never send it twice. It is best effort: a missing client e-mail or a dead queue is only logged and never changes the `200 OK` answer. It is not listed in the invoice's e-mail history.
- **Public endpoints** (not in OpenAPI, rate limited, no origin check on the return routes because myPOS returns the browser with a cross-site `POST`): `GET /api/pay/:token`, `POST /api/pay/:token/checkout`, `POST|GET /api/pay/:token/return/:result`.
- **Amount** = outstanding balance = gross − payments − credit notes + debit notes, computed under an invoice row lock.
- **OrderID** = `<invoice number>-<8 random characters>`, new for **every** checkout attempt (e.g. `0000000007-K3F9QZ2M`). myPOS rejects an OrderID it has already seen (`E_INVALID_PARAMS: order_id: Duplicate value`), and the public sandbox store is shared by every developer, so a plain invoice number collides across environments and retries. The webhook resolves the invoice through `payment_links.order_id`; whichever unpaid link the customer pays is the one that is recorded.
- **Payment** is a normal `payments` row: `method = CARD`, `created_by` = the user who generated the link, `notes` = `myPOS online payment (order …, ref <IPC_Trnref>)`. It follows all existing rules (insert-only, no overpay, outstanding recomputed).
- **Idempotency:** `payment_links.mypos_trnref` (`IPC_Trnref`) is unique. myPOS retries answer `200 OK` without a second payment.
- **Audit:** webhook writes are recorded as `source=api`, `actor_label=webhook:mypos` (no user).

## API

| Endpoint | Auth | Notes |
|---|---|---|
| `POST /api/invoices/:id/payment-link` | ADMIN, OFFICE (`manage Payment`) | `201 { payUrl, fields, checkoutUrl, amount, invoiceNumber }` (the UI uses `payUrl`). `409 INVOICE_NOT_ISSUED` (draft / cancelled), `409 CONFLICT` (credit/debit note), `422 INVOICE_ALREADY_PAID` (outstanding 0), `503 MYPOS_NOT_CONFIGURED`. |
| `GET /api/invoices/:id/payment-link/status` | ADMIN, OFFICE | `{ invoiceNumber, outstanding, gatewayConfigured, payUrl \| null, linkGenerated, lastLink: { id, amount, createdAt, paid, paidAt, transactionRef } \| null }`. The web app polls this every 5 s while the last link is unpaid. |
| `POST /api/mypos/webhook` | **public** (signature) | Raw `application/x-www-form-urlencoded`. See below. Not in OpenAPI. |

### Webhook behaviour

| Situation | Response | Effect |
|---|---|---|
| Signature valid, `IPCPurchaseNotify`, link found | `200` body `OK` | CARD payment recorded, link marked paid |
| Same `IPC_Trnref` again (retry) | `200 OK` | nothing |
| `IPCPurchaseRollback` | `200 OK` | ignored (we never recorded that payment) |
| Invalid / missing signature, malformed body | `400` | nothing |
| Unknown order (no link) | `404` | nothing |
| Link already paid / invoice not ISSUED (cancelled meanwhile) | `409` | nothing |
| Amount exceeds the outstanding (e.g. office recorded cash meanwhile) | `422 PAYMENT_EXCEEDS_OUTSTANDING` | nothing |
| Gateway not configured | `503` | nothing |

myPOS **cancels the transaction when it does not get exactly `200` + `OK`**. That is intentional for every rejection above: money is never taken without a matching payment row. Rejections are logged (WARN, or ERROR for unexpected failures) with the order id and `IPC_Trnref`; watch for them (see [MONITORING.md](./MONITORING.md)).

> The SDK's `validateWebhook` exposes no `paymentStatus`; `IPCPurchaseNotify` is only sent for successful payments. If a `PaymentStatus` field is present and is not `1`, the notification is ignored.

The body is read as the **raw string** (a dedicated Fastify parser in `create-app.ts`) because the signature covers the fields in wire order.

## Configuration

| Variable | Required | Meaning |
|---|---|---|
| `MYPOS_CONFIG_PACK` | yes (to enable) | Base64 pack from the client's myPOS portal: store id, wallet, RSA private key, **myPOS public certificate**, key index. Secret: contains the private key. Never commit, never log. |
| `MYPOS_CHECKOUT_URL` | no | Hosted checkout URL. Default **production** `https://www.mypos.com/vmp/checkout/`. Sandbox: `https://www.mypos.com/vmp/checkout-test/`. |
| `MYPOS_NOTIFY_URL` | no | Public HTTPS URL (no port) sent as `URL_Notify`. Default `APP_URL` + `/api/mypos/webhook`. Override with a tunnel in dev. |

Without `MYPOS_CONFIG_PACK` the API boots normally; only the two invoice endpoints answer `503 MYPOS_NOT_CONFIGURED` (the webhook too, which myPOS then cancels). A malformed pack gives the same 503 and an ERROR log, not a crash. Empty values (`MYPOS_CONFIG_PACK=`) count as unset.

Production checklist:

1. Put the client's production pack in `.env.production` (`MYPOS_CONFIG_PACK`, keep `MYPOS_CHECKOUT_URL` on production).
2. `APP_URL` must be the public **HTTPS** origin without a port (`URL_Notify` / `URL_OK` / `URL_Cancel` are built from it).
3. The notify URL must be reachable by myPOS without login (Caddy already proxies `/api/*`; the route is `@Public`).
4. The Caddy CSP allows the form to post to myPOS: `form-action 'self' https://www.mypos.com` (`infra/caddy/Caddyfile`). Without it the browser blocks the submit.
5. Run migrations (`payment_links` table).

## Testing with the myPOS sandbox

Public sandbox data (developers.mypos.com → Online Payments → Testing → Test Data):

| | |
|---|---|
| Checkout | `https://www.mypos.com/vmp/checkout-test` |
| Store ID (SID) | `000000000000010` |
| Wallet number | `61938166610` |
| Key index | `1` |

Use the **Configuration Pack** (base64) from that page as `MYPOS_CONFIG_PACK`.

```env
MYPOS_CONFIG_PACK=<base64 from the Test Data page>
MYPOS_CHECKOUT_URL=https://www.mypos.com/vmp/checkout-test/
MYPOS_NOTIFY_URL=https://<your-tunnel>.ngrok.app/api/mypos/webhook
```

Rules that bite:

- **The webhook must be public HTTPS, no port.** `localhost` can't receive it: start a tunnel (`ngrok http 3000`, or your deployed preview) and set `MYPOS_NOTIFY_URL`. Without a working notify URL the payment succeeds at myPOS but is rolled back / never recorded.
- Each test needs a **fresh invoice** (any invoice works: every attempt uses a new OrderID).
- 3D Secure is **not** performed in the sandbox; it is in production.
- Use myPOS test cards (Test Cards page). Some real cards are declined by the sandbox.
- A sandbox run proves the signed form is accepted and the notification arrives; the exact notification field set is myPOS's, so do one real sandbox payment before going live.

Manual test (with Mailpit at http://localhost:8025): issue an invoice → _Изпрати по имейл_ (leave _Добави бутон за плащане онлайн_ ticked) → open the mail in Mailpit → _Плати онлайн с карта_ → _Плати с карта_ → pay with a test card → the invoice page flips to _Плащането е потвърдено_ (poll) and a **Карта** payment appears. Or: _Плащане ▾ → Генерирай линк за плащане_ → copy / open the link. Restart the API **and the worker** after pulling these changes. `APP_URL` must be the address the customer can reach (a `localhost` link only works on your machine).

## Automated tests

CI never calls myPOS.

| Test | What it covers |
|---|---|
| `apps/api/test/mypos.spec.ts` | SDK **mocked**: not-configured / bad pack → 503, URL override, sandbox flag, webhook field order, rollback / status ignore, missing ref. No DB. |
| `apps/api/test/mypos-db.spec.ts` | Real Postgres (Testcontainers) + the real SDK **offline** with a throw-away RSA pair standing in for myPOS: pay-page token / public checkout / return redirects, e-mail button on/off, signed form verifies, roles, draft 409, paid 422, webhook 200/idempotent/400/404/409/422, partial payments + a fresh OrderID per attempt, audit actor. |
| `apps/api/test/env.spec.ts` | optional / empty `MYPOS_*`. |
| `apps/web/src/routes/_shell/__tests__/invoice-payment-link.test.tsx` | dialog shows amount + client e-mail, pay-link panel (copy / open), errors, paid transition announced once. |
| `apps/web/src/routes/__tests__/pay-page.test.tsx` | public pay page: amount, checkout form submit, paid / unavailable / processing / cancelled / invalid link. |
| `apps/web/e2e/mypos-payment-link.spec.ts` | Playwright: generate link, pay page is public and shows the amount, forged webhook 400, signed webhook → payment recorded, UI confirms by polling, retry idempotent. `playwright.config.ts` starts the API with a generated pack (`e2e/mypos-keys.ts`). |

## Known limits / follow-ups

- An invoice can be e-mailed only once (the BullMQ job id is `invoice_email:<id>:1`); to resend the pay link give the customer the copied URL.
- The pay-link token has no expiry; it is neutralised by the invoice leaving ISSUED / being paid.
- No refunds / reversals through myPOS (`IPCRefund`, `IPCReversal` exist in the SDK). A mistaken payment is still handled manually in the office ([PAYMENTS.md](./PAYMENTS.md)).
- No expiry on links (`expires_in` is not sent).
- Card tokens / stored cards are not used.
