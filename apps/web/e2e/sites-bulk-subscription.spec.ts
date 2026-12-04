import { expect, test, type Page } from "./fixtures.js";

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };

async function login(page: Page, creds: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(creds.email);
  await page.getByLabel("Парола", { exact: true }).fill(creds.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"));
}

test.describe("Sites bulk subscriptions", () => {
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name === "phone-390",
      "intentional: bulk subscription admin flow runs once on desktop",
    );
  });

  test("select 2 sites → bulk dialog → create monthly subscriptions", async ({ page }) => {
    await login(page, ADMIN);
    await page.goto("/sites");

    const boxes = page.getByTestId("sites-select-row");
    await expect(boxes.first()).toBeVisible({ timeout: 20_000 });
    expect(await boxes.count()).toBeGreaterThanOrEqual(2);

    await boxes.nth(0).click();
    // Row drawer must not open from a checkbox click.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await boxes.nth(1).click();

    const bar = page.getByTestId("sites-bulk-sub-bar");
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("2");

    await page.getByTestId("sites-bulk-sub-open").click();
    const dialog = page.getByTestId("sites-bulk-sub-dialog");
    await expect(dialog).toBeVisible();

    await page.getByTestId("sites-bulk-sub-frequency").click();
    await page.getByRole("option", { name: "Всеки месец" }).click();
    await page.getByTestId("sites-bulk-sub-rate").fill("50");

    await page.getByRole("alertdialog").getByRole("button", { name: "Създай", exact: true }).click();

    // Success: dialog closes and the selection bar disappears.
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(bar).toBeHidden();
  });
});
