import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 25 evidence screenshots (ignored unless PW_SCREENSHOTS=1).
 */

const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };
const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-25/screenshots",
);

test.skip(!process.env.PW_SCREENSHOTS, "Set PW_SCREENSHOTS=1 to capture evidence");

async function login(page: Page, who: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(who.email);
  await page.getByLabel("Парола", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function findIssuableVisit(page: Page): Promise<string> {
  const res = await page.request.get("/api/visits?page=1&pageSize=50");
  const body = await res.json();
  for (const v of body.items as Array<{ id: string }>) {
    const detail = await page.request.get(`/api/visits/${v.id}`);
    if (!detail.ok()) continue;
    const d = await detail.json();
    if (d.canIssueInvoice === true) return v.id;
  }
  throw new Error("No issuable visit — run seed-e2e-users.ts");
}

test("Task 25 screenshots", async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(OUT, { recursive: true });

  // FIELD visit detail — before/after issue (390 + 1440). Skip if no issuable visit
  // remains (prior evidence run already wrote the PNGs).
  await login(page, FIELD);
  let visitId: string | undefined;
  try {
    visitId = await findIssuableVisit(page);
  } catch {
    visitId = undefined;
  }
  if (visitId) {
    await page.goto(`/visits/${visitId}/edit`);
    await expect(page.getByTestId("visit-issue-invoice")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: resolve(OUT, "field-visit-issue-before-390.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({
      path: resolve(OUT, "field-visit-issue-before-1440.png"),
      fullPage: true,
    });

    await page.getByTestId("visit-issue-invoice").click();
    await expect(page.getByTestId("visit-issue-confirm")).toBeVisible();
    await page.getByRole("button", { name: "Издай" }).click();
    await expect(page.getByTestId("visit-invoice-issued")).toBeVisible({ timeout: 15_000 });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: resolve(OUT, "field-visit-issue-after-390.png"),
      fullPage: true,
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({
      path: resolve(OUT, "field-visit-issue-after-1440.png"),
      fullPage: true,
    });
  }

  // OFFICE service-report email ConfirmDialog
  await page.context().clearCookies();
  await login(page, OFFICE);
  const visits = await page.request.get("/api/visits?page=1&pageSize=50");
  const list = await visits.json();
  let emailVisit: string | undefined;
  for (const v of list.items as Array<{ id: string }>) {
    const detail = await page.request.get(`/api/visits/${v.id}`);
    if (!detail.ok()) continue;
    const d = await detail.json();
    if (d.canEmailServiceReport === true && d.clientEmail) {
      emailVisit = v.id;
      if (d.site?.name?.includes("T25 OFFICE")) break;
    }
  }
  expect(emailVisit).toBeTruthy();
  await page.goto(`/visits/${emailVisit}/edit`);
  const emailBtn = page.getByTestId("visit-email-report");
  await emailBtn.scrollIntoViewIfNeeded();
  await expect(emailBtn).toBeVisible({ timeout: 20_000 });
  await emailBtn.click();
  await expect(page.getByTestId("visit-email-confirm")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: resolve(OUT, "office-service-report-email-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: resolve(OUT, "office-service-report-email-390.png"),
    fullPage: true,
  });

  // Dashboard notifications — populated + empty (after mark-all if needed)
  await page.goto("/");
  const card = page.getByTestId("dashboard-notifications-card");
  await expect(card).toBeVisible();
  await expect(
    card
      .getByTestId("dashboard-notifications-list")
      .or(card.getByTestId("dashboard-notifications-empty")),
  ).toBeVisible({ timeout: 15_000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: resolve(OUT, "dashboard-notifications-populated-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: resolve(OUT, "dashboard-notifications-populated-390.png"),
    fullPage: true,
  });

  // Empty: mark all read via API then reload
  const markAll = await page.request.post("/api/notifications/read-all");
  expect(markAll.ok()).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId("dashboard-notifications-empty")).toBeVisible({
    timeout: 15_000,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: resolve(OUT, "dashboard-notifications-empty-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: resolve(OUT, "dashboard-notifications-empty-390.png"),
    fullPage: true,
  });
});
