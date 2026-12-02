import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 23 evidence screenshots at 1440 and 390 (ignored unless PW_SCREENSHOTS=1):
 *   - batch drawer result with the NOT_DUE skip reason
 *   - /payments with the debit note as its own row
 *   - /reports/revenue grouped by site with the «—» group note
 *   - /agreements filtered by the SMS service type
 *   - /settings/notifications sweep panel after «Изпълни сега»
 * Uses the seed-e2e-users.ts fixtures (tag __e2e_task23_v1__). Desktop project only;
 * the 390 px frame is captured with a resized viewport.
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const T23_AREA = "Я Task23 E2E Район";
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-23/screenshots",
);

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test("Task 23 evidence screenshots at 1440 and 390", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone-390",
    "intentional: one test captures both widths",
  );
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });
  await login(page);

  const shoot = async (name: string) => {
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(250);
      await page.screenshot({ path: resolve(OUT, `${name}-${width}.png`), fullPage: false });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  // Batch drawer: 2026-08, fixture area → one draft + NOT_DUE skip.
  await page.goto("/invoices");
  await page.getByTestId("batch-invoicing-open").click();
  await page.getByTestId("batch-month").fill("2026-08");
  await page.getByTestId("batch-area").selectOption({ label: T23_AREA });
  await page.getByTestId("batch-create").click();
  await expect(page.getByTestId("batch-result-skipped")).toContainText("Месецът не е дължим", {
    timeout: 30_000,
  });
  await shoot("batch-drawer-not-due");

  // Payments: debit note row next to its invoice.
  await page.goto("/payments");
  await page.locator("#pay-from").fill("2027-12-31");
  await page.locator("#pay-to").fill("2027-12-31");
  await expect(page.getByTestId("outstanding-row-0000009302")).toBeVisible({ timeout: 15_000 });
  await shoot("payments-debit-note-row");

  // Revenue grouped by site.
  await page.goto("/reports/revenue");
  await page.locator("#report-from").fill("2026-08-01");
  await page.locator("#report-to").fill("2026-08-31");
  await page.getByTestId("report-filter-groupby").click();
  await page.getByRole("option", { name: "По обект" }).click();
  await expect(page.getByTestId("report-no-site-note")).toBeVisible({ timeout: 15_000 });
  await shoot("revenue-by-site");

  // Agreements: SMS filter.
  await page.goto("/agreements");
  await page.getByTestId("agreements-filter-service").click();
  await page.getByRole("option", { name: "СЖП", exact: true }).click();
  await expect(page.getByTestId("agreement-service-type").first()).toHaveText("СЖП", {
    timeout: 15_000,
  });
  await shoot("agreements-sms-filter");

  // Notification sweep panel.
  await page.goto("/settings/notifications");
  await page.getByTestId("notifications-sweep-run").click();
  await expect(page.getByTestId("notifications-sweep-result")).toBeVisible({ timeout: 30_000 });
  await shoot("notifications-sweep-panel");
});
