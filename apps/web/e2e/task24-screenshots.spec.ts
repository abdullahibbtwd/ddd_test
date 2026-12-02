import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 24 step 8 evidence screenshots (ignored unless PW_SCREENSHOTS=1):
 *   - /visits list (1440, 390) with filters visible
 *   - /invoices list with filter bar + «Кредитно»/«Дебитно» on note rows
 *   - invoice detail at 900px: collapsed and expanded («Покажи детайли»)
 *   - drawer with dirty-state outside-click blocked (hint visible)
 *   - /cash ledger after a reversal (original + reversal row)
 *   - dashboard cert ≤7 tile with the correct count after D25
 *   - agreement list showing «Изтича» / «Подновен» / «Активен»
 *   - /settings/notifications with the sweep button
 * Uses seed-e2e-users.ts fixtures (tag __e2e_task24_v1__). Desktop project only;
 * dual widths are captured by resizing the viewport.
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };
const T24_CLIENT = "E2E T24 Клиент";
const T24_AREA = "Я Task24 E2E Район";
const TAG = "__e2e_task24_v1__";
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-24/screenshots",
);

async function login(page: Page, who = ADMIN) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(who.email);
  await page.getByLabel("Парола", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function getJson<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url);
  expect(res.ok(), `${url} → ${res.status()}`).toBeTruthy();
  return (await res.json()) as T;
}

async function t24ClientId(page: Page): Promise<string> {
  const body = await getJson<{ items: Array<{ id: string; name: string }> }>(
    page,
    `/api/clients?page=1&pageSize=20&search=${encodeURIComponent(T24_CLIENT)}`,
  );
  const hit = body.items.find((c) => c.name === T24_CLIENT);
  if (!hit) throw new Error(`Client «${T24_CLIENT}» not found — run seed-e2e-users.ts`);
  return hit.id;
}

type InvoiceListItem = {
  id: string;
  number: string | null;
  documentType: string;
  status: string;
};

async function t24Invoices(page: Page, qs = ""): Promise<InvoiceListItem[]> {
  const clientId = await t24ClientId(page);
  const body = await getJson<{ items: InvoiceListItem[] }>(
    page,
    `/api/invoices?page=1&pageSize=100&clientId=${clientId}${qs}`,
  );
  return body.items;
}

async function agingInvoice(page: Page, number: string): Promise<InvoiceListItem> {
  const items = await t24Invoices(page, "&type=INVOICE");
  const hit = items.find((i) => i.number === number);
  if (!hit) throw new Error(`Invoice ${number} not found — run seed-e2e-users.ts`);
  return hit;
}

test("Task 24 evidence screenshots", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone-390",
    "intentional: one test captures both widths",
  );
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });
  await login(page, OFFICE);

  const shoot = async (name: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(OUT, `${name}-${width}.png`), fullPage: false });
  };

  // ---- /visits list with filters (1440 + 390) ----
  await page.goto("/visits");
  await expect(page.getByTestId("visits-page")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("visits-filter-area").click();
  await page.getByRole("option", { name: T24_AREA }).click();
  await expect(page.getByTestId("visits-table")).toBeVisible({ timeout: 15_000 });
  await shoot("visits-list-filters", 1440, 900);
  await shoot("visits-list-filters", 390, 844);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- /invoices list: filter bar + «Кредитно»/«Дебитно» ----
  const clientId = await t24ClientId(page);
  let credits = await t24Invoices(page, "&type=CREDIT_NOTE");
  if (credits.length === 0) {
    const parent = await agingInvoice(page, "0000009404");
    const res = await page.request.post(`/api/invoices/${parent.id}/credit-note`, {
      data: {
        referencesInvoiceId: parent.id,
        reason: "E2E Task 24 screenshot credit",
        lines: [
          {
            description: "E2E T24 кредитно",
            quantity: "1",
            unitPrice: "3.00",
            vatRate: "20",
          },
        ],
      },
    });
    expect(res.status(), `credit-note → ${res.status()}`).toBe(201);
    credits = await t24Invoices(page, "&type=CREDIT_NOTE");
  }
  let debits = await t24Invoices(page, "&type=DEBIT_NOTE");
  if (debits.length === 0) {
    const parent = await agingInvoice(page, "0000009403");
    const res = await page.request.post(`/api/invoices/${parent.id}/debit-note`, {
      data: {
        referencesInvoiceId: parent.id,
        reason: "E2E Task 24 screenshot debit",
        lines: [
          {
            description: "E2E T24 дебитно",
            quantity: "1",
            unitPrice: "5.00",
            vatRate: "20",
          },
        ],
      },
    });
    expect(res.status(), `debit-note → ${res.status()}`).toBe(201);
    debits = await t24Invoices(page, "&type=DEBIT_NOTE");
  }
  expect(credits.length).toBeGreaterThan(0);
  expect(debits.length).toBeGreaterThan(0);

  await page.goto(`/invoices?clientId=${clientId}&from=2020-01-01&to=2030-12-31`);
  await expect(page.getByTestId("invoices-filter-client")).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByTestId("invoice-doc-tag").filter({ hasText: "Кредитно" }).first(),
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    page.getByTestId("invoice-doc-tag").filter({ hasText: "Дебитно" }).first(),
  ).toBeVisible();
  await shoot("invoices-list-filters-tags", 1440, 900);
  await shoot("invoices-list-filters-tags", 390, 844);

  // ---- invoice detail at 900px: collapsed + expanded ----
  const inv = await agingInvoice(page, "0000009402");
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(`/invoices/${inv.id}`);
  await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
  const toggle = page.getByTestId("invoice-lines-details-toggle");
  await expect(toggle).toHaveText("Покажи детайли");
  await page.screenshot({
    path: resolve(OUT, "invoice-detail-900-collapsed.png"),
    fullPage: false,
  });
  await toggle.click();
  await expect(toggle).toHaveText("Скрий детайли");
  await page.screenshot({
    path: resolve(OUT, "invoice-detail-900-expanded.png"),
    fullPage: false,
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- dirty drawer: outside click blocked + hint ----
  await page.goto("/clients");
  await page.getByRole("button", { name: "Нов клиент" }).click();
  const drawer = page.getByRole("dialog", { name: "Нов клиент" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("textbox").first().fill("Незапазен клиент screenshot");
  await expect(page.getByTestId("drawer-dirty-hint")).toHaveText(
    "Затворете с бутона X или Запази",
  );
  await page.mouse.click(8, 400);
  await expect(drawer).toBeVisible();
  await shoot("drawer-dirty-hint", 1440, 900);
  await shoot("drawer-dirty-hint", 390, 844);
  await drawer.getByRole("button", { name: "Затвори" }).click();
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- /cash ledger after a reversal ----
  type Ledger = {
    employees: Array<{
      employeeId: string;
      employeeName: string;
      days: Array<{
        entries?: Array<{
          id: string;
          kind?: string;
          notes: string | null;
          amount: string;
        }>;
      }>;
    }>;
  };
  const ledger = await getJson<Ledger>(page, "/api/reports/cash-ledger");
  const emp = ledger.employees.find((e) =>
    e.days.some((d) => d.entries?.some((x) => x.notes === TAG)),
  );
  if (!emp) throw new Error("Task 24 cash handover not found — run seed-e2e-users.ts");
  const entries = emp.days.flatMap((d) => d.entries ?? []).filter((x) => x.notes === TAG);
  const handover = entries.find((x) => (x.kind ?? "HANDOVER") === "HANDOVER");
  if (!handover) throw new Error("Task 24 handover entry missing");
  const alreadyReversed = entries.some((x) => x.kind === "REVERSAL");
  await page.goto("/cash");
  await page.getByTestId(`cash-employee-${emp.employeeId}`).click();
  if (!alreadyReversed) {
    await page.getByTestId(`cash-reverse-${handover.id}`).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByTestId("reverse-amount").fill("20");
    await dialog.getByTestId("reverse-reason").fill("E2E screenshot");
    const done = page.waitForResponse(
      (r) => r.url().includes("/reverse") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Реверсирай" }).click();
    expect((await done).status()).toBe(201);
  }
  await expect(page.locator('[data-testid^="cash-reversal-"]').first()).toBeVisible({
    timeout: 15_000,
  });
  await shoot("cash-ledger-reversal", 1440, 900);
  await shoot("cash-ledger-reversal", 390, 844);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- dashboard cert ≤7 tile (count matches expiring API) ----
  const certs = await getJson<{ total: number }>(
    page,
    "/api/health-certificates/expiring?days=7&page=1&pageSize=1",
  );
  await page.goto("/");
  await expect(page.getByTestId("dashboard-office")).toBeVisible({ timeout: 15_000 });
  const certTile = page.getByRole("link", { name: /Сертификати ≤ 7 дни/ });
  await expect(certTile).toBeVisible();
  await expect(certTile).toContainText(String(certs.total));
  await expect(certTile).toHaveAttribute("href", /expiringWithin=7/);
  await shoot("dashboard-certs-le7", 1440, 900);
  await shoot("dashboard-certs-le7", 390, 844);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- agreements: «Изтича» / «Подновен» / «Активен» ----
  await page.goto("/agreements");
  const clientFilter = page.getByTestId("agreements-filter-client").getByRole("combobox");
  await clientFilter.click();
  await clientFilter.fill(T24_CLIENT);
  await page.getByRole("option", { name: new RegExp(T24_CLIENT) }).click();
  const rows = page.getByRole("row", { name: new RegExp(T24_CLIENT) });
  await expect(rows.first()).toBeVisible({ timeout: 15_000 });
  const statuses = await rows.getByTestId("agreement-status").allInnerTexts();
  expect(statuses).toEqual(expect.arrayContaining(["Изтича", "Подновен", "Активен"]));
  await shoot("agreements-display-status", 1440, 900);
  await shoot("agreements-display-status", 390, 844);
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---- /settings/notifications with sweep button ----
  await login(page, ADMIN);
  await page.goto("/settings/notifications");
  const panel = page.getByTestId("notifications-sweep-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("notifications-sweep-run")).toBeVisible();
  await expect(panel.getByRole("checkbox", { name: "Без имейли" })).toBeVisible();
  await shoot("settings-notifications-sweep", 1440, 900);
  await shoot("settings-notifications-sweep", 390, 844);
});
