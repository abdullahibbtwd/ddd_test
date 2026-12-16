import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 31 evidence (PW_SCREENSHOTS=1):
 *   - new visit form with amountCollected and paymentMethod fields
 *   - cancelled invoice detail view after clicking "Анулирай" with a reason
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-31/screenshots",
);

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test("Task 31 evidence screenshots", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "evidence is captured on desktop");
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  await login(page);

  // 1. New visit form with amountCollected + paymentMethod fields
  const sites = await page.request.get("/api/sites?page=1&pageSize=1");
  expect(sites.ok()).toBeTruthy();
  const siteId = ((await sites.json()) as { items: Array<{ id: string }> }).items[0]?.id;
  if (!siteId) throw new Error("No site in the e2e database");

  await page.goto(`/visits/new?siteId=${siteId}`);
  await expect(page.getByTestId("visit-amount-collected")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("visit-payment-method")).toBeVisible();
  await page.getByTestId("visit-amount-collected").fill("85.00");
  await page.getByTestId("visit-payment-method").click();
  await page.getByRole("option", { name: "В брой" }).click();
  await page.screenshot({ path: resolve(OUT, "visit-form-amount.png"), fullPage: true });

  // 2. Cancelled invoice via the UI "Анулирай" button
  const clients = await page.request.get("/api/clients?page=1&pageSize=1");
  expect(clients.ok()).toBeTruthy();
  const clientId = ((await clients.json()) as { items: Array<{ id: string }> }).items[0]?.id;
  if (!clientId) throw new Error("No client in the e2e database");

  const draft = await page.request.post("/api/invoices", {
    data: {
      clientId,
      lines: [
        {
          description: "Месечна ДДД обработка",
          quantity: "1.000",
          unitPrice: "120.00",
          vatRate: "20.00",
        },
      ],
    },
  });
  expect(draft.ok()).toBeTruthy();
  const invoiceId = ((await draft.json()) as { id: string }).id;
  const issued = await page.request.post(`/api/invoices/${invoiceId}/issue`, { data: {} });
  expect(issued.ok()).toBeTruthy();

  await page.goto(`/invoices/${invoiceId}`);
  await expect(page.getByTestId("invoice-menu-more")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("invoice-menu-more").click();
  await page.getByTestId("invoice-cancel-open").click();
  await page
    .getByTestId("invoice-cancel-reason")
    .fill("Дублирана фактура по погрешка");
  await page.getByRole("button", { name: "Анулирай" }).last().click();

  await expect(page.getByTestId("invoice-detail-status")).toHaveText("Анулирана", {
    timeout: 15_000,
  });
  await expect(page.getByTestId("invoice-cancelled-direct-banner")).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.waitForTimeout(300);
  await page.screenshot({ path: resolve(OUT, "cancelled-invoice.png"), fullPage: true });
});
