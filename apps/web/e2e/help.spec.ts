import { expect, test, type Page } from "./fixtures.js";

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(who.email);
  await page.getByLabel("Парола", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test.describe("in-app help (role-specific)", () => {
  test("FIELD sees only field content", async ({ page }) => {
    await login(page, FIELD);
    await page.getByTestId("nav-help").click();
    await expect(page).toHaveURL(/\/help/);
    await expect(page.getByTestId("help-page")).toHaveAttribute("data-help-role", "FIELD");

    await expect(page.getByTestId("help-section-intro")).toBeVisible();
    await expect(page.getByTestId("help-section-field-visits")).toBeVisible();
    await expect(page.getByTestId("help-section-field-neot")).toBeVisible();

    await expect(page.getByTestId("help-section-admin-company")).toHaveCount(0);
    await expect(page.getByTestId("help-section-admin-users")).toHaveCount(0);
    await expect(page.getByTestId("help-section-office-clients")).toHaveCount(0);
    await expect(page.getByTestId("help-section-office-reports")).toHaveCount(0);

    await expect(page.getByTestId("help-download-full")).toBeVisible();
    await expect(page.getByTestId("help-download-cheat")).toBeVisible();
    await expect(page.getByTestId("help-download-full")).toHaveAttribute(
      "href",
      "/manual/DDD-CRM-Manual-Field.pdf",
    );
  });

  test("ADMIN sees full content", async ({ page }) => {
    await login(page, ADMIN);
    await page.getByTestId("nav-help").click();
    await expect(page).toHaveURL(/\/help/);
    await expect(page.getByTestId("help-page")).toHaveAttribute("data-help-role", "ADMIN");

    await expect(page.getByTestId("help-section-intro")).toBeVisible();
    await expect(page.getByTestId("help-section-admin-company")).toBeVisible();
    await expect(page.getByTestId("help-section-admin-users")).toBeVisible();
    await expect(page.getByTestId("help-section-office-clients")).toBeVisible();
    await expect(page.getByTestId("help-section-office-reports")).toBeVisible();
    await expect(page.getByTestId("help-section-field-visits")).toBeVisible();

    await expect(page.getByTestId("help-download-full")).toHaveAttribute(
      "href",
      "/manual/DDD-CRM-Manual-Full.pdf",
    );
  });
});
