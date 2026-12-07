import { execFile } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 29 evidence (PW_SCREENSHOTS=1):
 *   - invoice PDF with the VAT Act lines
 *   - error toast when a handover exceeds the cash balance
 *   - visit form amount collected + payment method
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-29/screenshots",
);

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test.use({
  consoleGuard: {
    allowApiFailures: [{ status: 422, url: /\/api\/cash-handovers/ }],
  },
});

test("Task 29 evidence screenshots", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "evidence is captured on desktop");
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });
  await login(page);

  const sites = await page.request.get("/api/sites?page=1&pageSize=1");
  expect(sites.ok()).toBeTruthy();
  const siteId = ((await sites.json()) as { items: Array<{ id: string }> }).items[0]?.id;
  if (!siteId) throw new Error("No site in the e2e database");

  await page.goto(`/visits/new?siteId=${siteId}`);
  await expect(page.getByTestId("visit-amount-collected")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("visit-payment-method")).toBeVisible();
  await page.getByTestId("visit-amount-collected").fill("50");
  await page.getByTestId("visit-payment-method").click();
  await page.getByRole("option", { name: "В брой" }).click();
  await page.screenshot({ path: resolve(OUT, "visit-form-amount.png"), fullPage: true });

  await page.goto("/cash");
  await page.getByTestId("cash-handover-open").click();
  await page.getByTestId("handover-employee").click();
  await page.getByRole("option").first().click();
  await page.getByTestId("handover-amount").fill("999999.99");
  await page.getByTestId("handover-save").click();
  const toast = page.locator("[data-sonner-toast]").filter({
    hasText: "Сумата за предаване надвишава наличната каса.",
  });
  await expect(toast.first()).toBeVisible({ timeout: 10_000 });
  await expect(toast.first()).toHaveCSS("opacity", "1");
  await page.screenshot({ path: resolve(OUT, "error-toast.png") });

  const clients = await page.request.get("/api/clients?page=1&pageSize=1");
  expect(clients.ok()).toBeTruthy();
  const clientId = ((await clients.json()) as { items: Array<{ id: string }> }).items[0]?.id;
  if (!clientId) throw new Error("No client in the e2e database");
  const draft = await page.request.post("/api/invoices", {
    data: {
      clientId,
      lines: [
        {
          description: "Task 29 PDF",
          quantity: "1",
          unitPrice: "100.00",
          vatRate: "20",
        },
      ],
    },
  });
  expect(draft.ok()).toBeTruthy();
  const invoiceId = ((await draft.json()) as { id: string }).id;
  const issued = await page.request.post(`/api/invoices/${invoiceId}/issue`, { data: {} });
  expect(issued.ok()).toBeTruthy();

  const pdf = await page.request.get(`/api/invoices/${invoiceId}/pdf`);
  expect(pdf.ok()).toBeTruthy();
  const pdfPath = resolve(OUT, "invoice-pdf-vat.pdf");
  writeFileSync(pdfPath, await pdf.body());
  // Chromium's PDF viewer screenshots blank in headless mode. Render page 1
  // with Quick Look so the VAT Act lines are actually visible.
  await promisify(execFile)("qlmanage", ["-t", "-s", "2000", "-o", OUT, pdfPath]);
  renameSync(resolve(OUT, "invoice-pdf-vat.pdf.png"), resolve(OUT, "invoice-pdf-vat.png"));
});
