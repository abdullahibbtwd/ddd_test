import { createSign } from "node:crypto";
import { expect, test, type Page } from "./fixtures.js";
import { loadMyposE2eKeys } from "./mypos-keys.js";

/**
 * Task 32: myPOS online payment link, end to end.
 * issue invoice → "Генерирай линк за плащане" → pay-page link shown →
 * simulate the myPOS webhook → payment recorded and confirmed in the UI.
 * No call ever leaves the machine: the myPOS form is never submitted.
 */

const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(OFFICE.email);
  await page.getByLabel("Парола", { exact: true }).fill(OFFICE.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

/** myPOS signature: base64(values joined by "-"), RSA-SHA256, base64. */
function notifyBody(orderId: string, amount: string, trnref: string): string {
  const fields: Record<string, string> = {
    IPCmethod: "IPCPurchaseNotify",
    SID: "000000000000010",
    Amount: amount,
    Currency: "EUR",
    OrderID: orderId,
    IPC_Trnref: trnref,
    RequestDateTime: "2026-12-16 10:00:00",
  };
  const signer = createSign("RSA-SHA256");
  signer.update(Buffer.from(Object.values(fields).join("-")).toString("base64"));
  const Signature = signer.sign(loadMyposE2eKeys().privateKey, "base64");
  return new URLSearchParams({ ...fields, Signature }).toString();
}

test.use({
  consoleGuard: {
    // The webhook is deliberately sent once with a bad signature.
    allowApiFailures: [{ status: 400, url: /\/api\/mypos\/webhook/ }],
  },
});

test("payment link: pay page link, webhook records a CARD payment, UI confirms", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone-390", "mutating flow runs once on desktop");
  test.setTimeout(120_000);
  await login(page);

  // Fresh 120.00 invoice per run (an invoice can only be paid once).
  const clients = await page.request.get("/api/clients?page=1&pageSize=5");
  const clientId = ((await clients.json()) as { items: Array<{ id: string }> }).items[0]
    ?.id;
  if (!clientId) throw new Error("No client in the e2e database");
  const draft = await page.request.post("/api/invoices", {
    data: {
      clientId,
      lines: [
        {
          description: "Task 32 myPOS линк",
          quantity: "1",
          unitPrice: "100.00",
          vatRate: "20",
        },
      ],
    },
  });
  expect(draft.ok()).toBeTruthy();
  const invoiceId = ((await draft.json()) as { id: string }).id;
  const issued = await page.request.post(`/api/invoices/${invoiceId}/issue`, {
    data: {},
  });
  expect(issued.ok()).toBeTruthy();
  const number = ((await issued.json()) as { number: string }).number;

  // The API must be running with the e2e myPOS pack (not PW_REUSE'd without it).
  const probe = await page.request.get(`/api/invoices/${invoiceId}/payment-link/status`);
  expect(probe.ok()).toBeTruthy();

  await page.goto(`/invoices/${invoiceId}`);
  await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("invoice-payment-link-panel")).toHaveCount(0);

  // Confirm dialog shows the amount and the client e-mail.
  await page.getByTestId("invoice-menu-payment").click();
  await page.getByTestId("invoice-payment-link-open").click();
  await expect(page.getByTestId("payment-link-amount")).toContainText("120");
  await expect(page.getByTestId("payment-link-client-email")).toBeVisible();
  await page.getByRole("button", { name: "Генерирай линк" }).click();

  // The customer pay-page link is shown (copy / open).
  const payUrl = await page.getByTestId("payment-link-url").inputValue();
  expect(payUrl).toMatch(/\/pay\/[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId("payment-link-copy")).toBeVisible();

  // The public pay page needs no login and shows the invoice + live amount.
  const anon = await page.context().browser()!.newContext({ baseURL: page.url() });
  const payPage = await anon.newPage();
  await payPage.goto(new URL(payUrl).pathname);
  await expect(payPage.getByTestId("pay-amount")).toContainText("120");
  await expect(payPage.getByTestId("pay-button")).toBeVisible();
  await anon.close();

  // OrderID is "<invoice number>-<random>": fetch the one the webhook must carry.
  const checkout = await page.request.post(`/api/invoices/${invoiceId}/payment-link`, {
    data: {},
  });
  expect(checkout.ok()).toBeTruthy();
  const orderId = ((await checkout.json()) as { fields: Record<string, string> }).fields
    .OrderID!;
  expect(orderId).toMatch(new RegExp(`^${number}-[A-Z2-9]{8}$`));

  // A forged webhook is refused.
  const forged = await page.request.post("/api/mypos/webhook", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    data: notifyBody(orderId, "120.00", "E2E-FORGED").replace(
      /Signature=[^&]*/,
      "Signature=AAAA",
    ),
  });
  expect(forged.status()).toBe(400);

  // The real one is accepted with exactly 200 + "OK" (what myPOS requires).
  const trnref = `E2E-${Date.now()}`;
  const body = notifyBody(orderId, "120.00", trnref);
  const hook = await page.request.post("/api/mypos/webhook", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    data: body,
  });
  expect(hook.status()).toBe(200);
  expect(await hook.text()).toBe("OK");

  // Payment recorded server-side…
  const payments = await page.request.get(`/api/invoices/${invoiceId}/payments`);
  const list = (await payments.json()) as {
    outstanding: string;
    items: Array<{ method: string; amount: string; notes: string | null }>;
  };
  expect(list.outstanding).toBe("0.00");
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).toMatchObject({ method: "CARD", amount: "120.00" });
  expect(list.items[0]!.notes).toContain(trnref);

  // …and the open invoice page confirms it by polling (no manual refresh).
  await expect(page.getByTestId("payment-link-paid")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("invoice-outstanding-line")).toContainText("Платена");
  // Nothing left to collect: the "card payment link" entry is gone from the menu.
  await page.getByTestId("invoice-menu-payment").click();
  await expect(page.getByTestId("invoice-add-payment")).toBeVisible();
  await expect(page.getByTestId("invoice-payment-link-open")).toHaveCount(0);

  // myPOS retries are idempotent.
  const retry = await page.request.post("/api/mypos/webhook", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    data: body,
  });
  expect(retry.status()).toBe(200);
  const after = await page.request.get(`/api/invoices/${invoiceId}/payments`);
  expect(((await after.json()) as { items: unknown[] }).items).toHaveLength(1);
});
