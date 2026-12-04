import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/rambo-mock.xlsx",
);

async function login(page: Page, creds: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(creds.email);
  await page.getByLabel("Парола", { exact: true }).fill(creds.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"));
}

test.describe("RamboBook import Phase 1", () => {
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name === "phone-390",
      "intentional: import admin flow runs once on desktop",
    );
  });

  test("upload → dry-run summary → confirm → rows in DB", async ({ page }) => {
    await login(page, ADMIN);
    await page.goto("/settings/import");

    await expect(page.getByTestId("import-confirm")).toBeDisabled();

    await page.getByTestId("import-file-input").setInputFiles(FIXTURE);
    await expect(page.getByTestId("import-summary")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("import-summary")).toContainText(/клиенти|clients/i);
    await expect(page.getByTestId("import-confirm")).toBeEnabled();

    await page.getByTestId("import-confirm").click();
    await expect(page.getByTestId("import-rollback")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("import-status")).toContainText(/записан|committed/i);

    // Verify via API that imported clients exist.
    const clients = await page.request.get("/api/clients?page=1&pageSize=50&search=E2E%20Импорт");
    expect(clients.ok()).toBeTruthy();
    const body = await clients.json();
    const items = body.items as Array<{ name: string; eik?: string | null }>;
    expect(items.some((c) => c.name.includes("E2E Импорт"))).toBeTruthy();

    const sites = await page.request.get("/api/sites?page=1&pageSize=50&search=E2E");
    expect(sites.ok()).toBeTruthy();
    const siteBody = await sites.json();
    expect((siteBody.items as unknown[]).length).toBeGreaterThanOrEqual(1);
  });
});
