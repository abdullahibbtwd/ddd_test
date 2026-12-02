import { expect, test, type Page } from "./fixtures.js";

const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };
const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };

async function login(page: Page, creds: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(creds.email);
  await page.getByLabel("Парола", { exact: true }).fill(creds.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"));
}

test.describe("Task 25 gaps", () => {
  // Mutating / one-shot flows: desktop only (FIELD cases set their own 390px viewport).
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name === "phone-390",
      "intentional: Task 25 gap flows run once on desktop",
    );
  });

  test("FIELD (390px): issue invoice from own visit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, FIELD);

    // Find FIELD-owned uninvoiced T25 visit via API.
    const visits = await page.request.get("/api/visits?page=1&pageSize=50");
    expect(visits.ok()).toBeTruthy();
    const body = await visits.json();
    const mine = (body.items as Array<{
      id: string;
      canIssueInvoice?: boolean;
      site?: { name?: string };
      notes?: string | null;
    }>).find(
      (v) =>
        v.canIssueInvoice === true ||
        (v.site?.name?.includes("T25 FIELD") ?? false),
    );
    // List may omit flags — fall back to detail scan.
    let visitId = mine?.id;
    if (!visitId) {
      for (const v of body.items as Array<{ id: string }>) {
        const detail = await page.request.get(`/api/visits/${v.id}`);
        if (!detail.ok()) continue;
        const d = await detail.json();
        if (d.canIssueInvoice === true) {
          visitId = v.id;
          break;
        }
      }
    }
    expect(visitId).toBeTruthy();

    await page.goto(`/visits/${visitId}/edit`);
    await expect(page.getByTestId("visit-issue-invoice")).toBeVisible();
    await page.getByTestId("visit-issue-invoice").click();
    await expect(page.getByTestId("visit-issue-confirm")).toBeVisible();
    await page.getByRole("button", { name: "Издай" }).click();
    await expect(page.getByTestId("visit-invoice-issued")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("visit-invoice-pdf")).toBeVisible();
  });

  test("FIELD: no issue button on another user's visit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, FIELD);

    const visits = await page.request.get("/api/visits?page=1&pageSize=50");
    const body = await visits.json();
    let otherId: string | undefined;
    for (const v of body.items as Array<{ id: string }>) {
      const detail = await page.request.get(`/api/visits/${v.id}`);
      if (!detail.ok()) continue;
      const d = await detail.json();
      if (d.canIssueInvoice === false && !d.invoice) {
        // Prefer OFFICE-created T25 visit if present.
        if (d.site?.name?.includes("T25 OFFICE") || d.createdBy) {
          otherId = v.id;
          if (d.site?.name?.includes("T25 OFFICE")) break;
        }
      }
    }
    // If we only have own visits, open an OFFICE visit by searching seed tag via list.
    if (!otherId) {
      test.skip(true, "No non-issuable foreign visit in seed for this FIELD user");
    }

    await page.goto(`/visits/${otherId}/edit`);
    await expect(page.getByTestId("visit-issue-invoice")).toHaveCount(0);
  });

  test("OFFICE: email service report shows queued message", async ({ page }) => {
    await login(page, OFFICE);

    const visits = await page.request.get("/api/visits?page=1&pageSize=50");
    const body = await visits.json();
    let visitId: string | undefined;
    for (const v of body.items as Array<{ id: string }>) {
      const detail = await page.request.get(`/api/visits/${v.id}`);
      if (!detail.ok()) continue;
      const d = await detail.json();
      if (d.canEmailServiceReport === true && d.clientEmail) {
        visitId = v.id;
        if (d.site?.name?.includes("T25 OFFICE")) break;
      }
    }
    expect(visitId).toBeTruthy();

    await page.goto(`/visits/${visitId}/edit`);
    await expect(page.getByTestId("visit-email-report")).toBeVisible();

    const emailPromise = page.waitForResponse(
      (r) =>
        r.url().includes("/service-report/email") && r.request().method() === "POST",
    );
    await page.getByTestId("visit-email-report").click();
    await expect(page.getByTestId("visit-email-confirm")).toBeVisible();
    await page.getByRole("button", { name: "Изпрати" }).click();
    const emailRes = await emailPromise;
    expect(emailRes.status()).toBe(202);
    const queued = page.getByTestId("visit-email-queued");
    await expect(queued).toBeVisible();
    expect(await queued.innerText()).toMatch(/в опашка/i);
  });

  test("Dashboard notifications card navigates on click", async ({ page }) => {
    await login(page, OFFICE);
    await page.goto("/");
    const card = page.getByTestId("dashboard-notifications-card");
    await expect(card).toBeVisible();

    // Wait until the card leaves the loading state (list or empty).
    await expect(
      card.getByTestId("dashboard-notifications-list").or(
        card.getByTestId("dashboard-notifications-empty"),
      ),
    ).toBeVisible({ timeout: 15_000 });

    const list = card.getByTestId("dashboard-notifications-list");
    if ((await list.count()) === 0) {
      await expect(card.getByTestId("dashboard-notifications-empty")).toBeVisible();
      return;
    }

    await list.locator("button").first().click();
    await page.waitForURL((url) => url.pathname !== "/");
  });
});
