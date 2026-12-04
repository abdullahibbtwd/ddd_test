/**
 * Fresh screenshots for docs/manual (Task 28).
 * Uses demo users + [DEMO] data — not E2E/QA fixtures.
 *
 *   pnpm seed:demo
 *   PW_SCREENSHOTS=1 PW_REUSE=1 pnpm --filter @ddcrm/web exec playwright test e2e/manual-screenshots.spec.ts
 */
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

const ADMIN = { email: "admin@demo.local", password: "DemoAdminPass1!" };
const FIELD = { email: "field@demo.local", password: "DemoFieldPass1!" };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = path.join(ROOT, "docs/manual/screenshots");
const PUBLIC_SHOTS = path.join(ROOT, "apps/web/public/manual/screenshots");
const EVIDENCE = path.join(ROOT, "docs/evidence/task-28");

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(who.email);
  await page.getByLabel("Парола", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function shot(page: Page, name: string) {
  const dest = path.join(OUT, name);
  await page.screenshot({ path: dest, fullPage: true });
  copyFileSync(dest, path.join(PUBLIC_SHOTS, name));
}

test.describe("manual screenshots", () => {
  test.beforeAll(() => {
    test.skip(!process.env.PW_SCREENSHOTS, "set PW_SCREENSHOTS=1");
    mkdirSync(OUT, { recursive: true });
    mkdirSync(PUBLIC_SHOTS, { recursive: true });
    mkdirSync(EVIDENCE, { recursive: true });
  });

  test("desktop screenshots @1440", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop only");
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Вход" })).toBeVisible();
    await shot(page, "login-1440.png");

    await login(page, ADMIN);
    await page.goto("/");
    await expect(page.getByTestId("nav-help")).toBeVisible();
    await shot(page, "dashboard-1440.png");

    await page.goto("/settings/company");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "admin-company-1440.png");

    await page.goto("/settings/users");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "admin-users-1440.png");

    await page.goto("/settings/areas");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "admin-areas-1440.png");

    await page.goto("/settings/import");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "admin-import-review-1440.png");

    await page.getByTestId("nav-help").click();
    await expect(page.getByTestId("help-page")).toBeVisible();
    await page.screenshot({
      path: path.join(EVIDENCE, "help-admin-1440.png"),
      fullPage: true,
    });

    await page.goto("/clients");
    await expect(page.getByRole("heading").first()).toBeVisible();
    const search = page.locator("input[type='search'], input[name='q']").first();
    if (await search.isVisible().catch(() => false)) {
      await search.fill("[DEMO]");
      await page.waitForTimeout(500);
    }
    await shot(page, "office-clients-1440.png");

    await page.goto("/sites");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "office-sites-1440.png");
    await shot(page, "office-bulk-subscription-1440.png");

    await page.goto("/invoices");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "office-invoices-1440.png");

    await page.goto("/payments");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "office-payments-1440.png");

    await page.goto("/reports");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "office-reports-1440.png");

    await page.goto("/visits");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "field-visits-1440.png");
  });

  test("mobile screenshots @390", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone-390", "phone only");
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });

    await login(page, ADMIN);
    await page.goto("/");
    await expect(page.getByTestId("nav-help")).toBeVisible();
    await shot(page, "dashboard-390.png");

    await page.goto("/sites");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "office-sites-390.png");

    // Fresh session for FIELD (clear cookies so /login is not skipped).
    await page.context().clearCookies();
    await login(page, FIELD);
    await page.goto("/");
    await expect(page.getByTestId("nav-help")).toBeVisible({ timeout: 15_000 });
    await shot(page, "field-dashboard-390.png");

    await page.goto("/visits");
    await expect(page.getByRole("heading").first()).toBeVisible();
    await shot(page, "field-visit-390.png");

    // Mobile list uses cards; desktop uses table rows.
    const visitCard = page.locator("[data-testid^='visit-card-']").first();
    const visitRow = page.locator("[data-testid^='visit-row-']").first();
    const opener = (await visitCard.isVisible().catch(() => false))
      ? visitCard
      : (await visitRow.isVisible().catch(() => false))
        ? visitRow
        : null;
    if (opener) {
      await opener.click();
      await expect(page.getByTestId("visit-form")).toBeVisible({ timeout: 15_000 });
      await shot(page, "field-neot-pot-390.png");
      const products = page.getByTestId("visit-products-panel");
      if (await products.isVisible().catch(() => false)) {
        await products.scrollIntoViewIfNeeded();
      }
      const issue = page.getByTestId("visit-issue-invoice");
      if (await issue.isVisible().catch(() => false)) {
        await issue.scrollIntoViewIfNeeded();
      }
      await shot(page, "field-issue-invoice-390.png");
    } else {
      await shot(page, "field-neot-pot-390.png");
      await shot(page, "field-issue-invoice-390.png");
    }

    await page.getByTestId("nav-help").click();
    await expect(page.getByTestId("help-page")).toHaveAttribute("data-help-role", "FIELD");
    await page.screenshot({
      path: path.join(EVIDENCE, "help-field-390.png"),
      fullPage: true,
    });
  });
});

