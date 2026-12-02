import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test, type Page } from "./fixtures.js";

const execFileAsync = promisify(execFile);

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };
const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };
const NOTIFY_YES = "e2e-notify-yes@e2e.local";
const NOTIFY_NO = "e2e-notify-no@e2e.local";

type NotifyProbe = {
  yesNotify: boolean | null;
  yesId: string | null;
  noNotify: boolean | null;
  agreementId: string | null;
  agreementClientId: string | null;
  notificationId: string | null;
  recipientClientId: string | null;
  emailEventId: string | null;
  sentAt: string | null;
};

function repoRoot(): string {
  return process.cwd().endsWith("/apps/web")
    ? process.cwd().slice(0, -"/apps/web".length)
    : process.cwd();
}

async function runApiScript(script: string): Promise<string> {
  const { stdout, stderr } = await execFileAsync(
    "pnpm",
    ["--filter", "@ddcrm/api", "exec", "tsx", script],
    // Seed/sweep can emit more than Node's 1MB default when fixtures grow.
    { cwd: repoRoot(), maxBuffer: 16 * 1024 * 1024 },
  );
  return `${stdout}${stderr}`;
}

async function probeNotify(): Promise<NotifyProbe> {
  const out = await runApiScript("scripts/probe-e2e-client-email.ts");
  const line = out
    .trim()
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{"))
    .at(-1);
  return JSON.parse(line ?? "{}") as NotifyProbe;
}

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(email);
  await page.getByLabel("Парола", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

function bell(page: Page) {
  return page.locator("[data-testid=notification-bell]:visible");
}

async function unreadCount(page: Page): Promise<number> {
  const badge = page.locator("[data-testid=notification-bell-count]:visible");
  await expect(badge).toBeVisible();
  return Number(await badge.textContent());
}

test.describe("notifications", () => {
  test("ADMIN 1440 bell, navigation, mark all, summary", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop bell popover");
    test.setTimeout(90_000);
    // Re-seed so the fixed E2E-N-INV row is not crowded off the bell's first page.
    await runApiScript("scripts/seed-e2e-users.ts");
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, ADMIN.email, ADMIN.password);
    const before = await unreadCount(page);
    expect(before).toBeGreaterThan(0);
    await bell(page).click();
    await expect(page.getByTestId("notification-popover")).toBeVisible();
    const seeded = page
      .getByTestId("notification-item-INVOICE_OVERDUE")
      .filter({ hasText: "E2E-N-INV" });
    // count()>0 can still include off-viewport/hidden bell rows; only click when visible.
    const seededVisible = await seeded
      .first()
      .waitFor({ state: "visible", timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (!seededVisible) {
      // Bell first page crowded — open from the full list (same as OFFICE 390).
      // Use the bell popover's see-all testid (dashboard also has «Виж всички»).
      await page.getByTestId("notification-see-all").click();
      await expect(page.getByTestId("notifications-page")).toBeVisible();
      await page.getByTestId("notifications-filter-kind").click();
      await page.getByRole("option", { name: "Просрочена фактура" }).click();
      const row = page.getByTestId("notification-row-open-INVOICE_OVERDUE").filter({
        hasText: "E2E-N-INV",
      });
      await expect(row.first()).toBeVisible({ timeout: 15_000 });
      await row.first().click();
    } else {
      await seeded.first().click();
    }
    await expect(page).toHaveURL(/\/invoices\//);
    await expect.poll(() => unreadCount(page)).toBeLessThan(before);

    await page.goto("/notifications");
    await expect(page.getByTestId("notifications-page")).toBeVisible();
    await expect(page.getByTestId("notifications-summary")).toBeVisible();
    await page.getByTestId("notifications-mark-all").click();
    await expect(page.getByTestId("notification-bell-count")).toHaveCount(0);
    console.log("ADMIN1440=1");
  });

  test("OFFICE 390 bottom sheet and list", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone-390", "phone sheet");
    test.setTimeout(60_000);
    // Re-seed fixed e2e rows; swept INVOICE_OVERDUE noise can still crowd the
    // bell's first page, so FOOD is opened from the full list.
    await runApiScript("scripts/seed-e2e-users.ts");
    await login(page, OFFICE.email, OFFICE.password);
    await bell(page).click();
    await expect(page.getByTestId("notification-bell-sheet")).toBeVisible();
    await page.getByRole("link", { name: "Виж всички" }).click();
    await expect(page.getByTestId("notifications-page")).toBeVisible();
    // Sweep creates many HIGH invoice rows; filter to the seeded food kind.
    // Full list uses notification-row-* testids (bell uses notification-item-*).
    await page.getByTestId("notifications-filter-kind").click();
    await page.getByRole("option", { name: "ХВП график е дължим" }).click();
    const foodItem = page.getByTestId("notification-row-open-FOOD_SCHEDULE_DUE");
    await expect(foodItem).toBeVisible({ timeout: 15_000 });
    await foodItem.click();
    await expect(page).toHaveURL(/\/food/);
    await page.goto("/notifications");
    await expect(page.getByTestId("notifications-page")).toBeVisible();
    await expect(page.getByTestId("notifications-summary")).toHaveCount(0);
    console.log("OFFICE390=1");
  });

  test("FIELD 390 sees only their bell and no summary", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "phone-390", "phone field");
    await login(page, FIELD.email, FIELD.password);
    await bell(page).click();
    await expect(page.getByTestId("notification-bell-sheet")).toBeVisible();
    await expect(page.getByText(/E2E-N-FIELD/)).toBeVisible();
    await expect(page.getByText(/E2E-N-INV/)).toHaveCount(0);
    await page.goto("/notifications");
    await expect(page.getByTestId("notifications-summary")).toHaveCount(0);
    console.log("FIELD390=1");
  });

  test("CLIENT_CONTACT email via sweep and admin summary count", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "mailpit once");
    test.setTimeout(180_000);

    // Seed first so notify clients/agreements exist before the sweep.
    const seedOut = await runApiScript("scripts/seed-e2e-users.ts");
    expect(seedOut).toMatch(/seeded e2e notifications/);

    const before = await probeNotify();
    expect(before.yesNotify).toBe(true);
    expect(before.noNotify).toBe(false);
    expect(before.yesId).toBeTruthy();
    expect(before.agreementId).toBeTruthy();
    expect(before.agreementClientId).toBe(before.yesId);
    // Seed clears prior CLIENT_CONTACT rows so the sweep can insert fresh ones.
    expect(before.notificationId).toBeNull();

    await runApiScript("scripts/run-notification-sweep.ts");

    const after = await probeNotify();
    expect(after.notificationId).toBeTruthy();
    expect(after.recipientClientId).toBe(before.yesId);
    expect(after.emailEventId).toBeTruthy();
    expect(after.sentAt).toBeTruthy();

    const list = await fetch(
      `http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(NOTIFY_YES)}`,
    );
    expect(list.ok).toBeTruthy();
    const body = (await list.json()) as {
      messages?: Array<{ ID: string }>;
    };
    expect((body.messages ?? []).length).toBeGreaterThan(0);
    const hit = (body.messages ?? [])[0]!;
    const detail = await fetch(`http://127.0.0.1:8025/api/v1/message/${hit.ID}`);
    const message = (await detail.json()) as { Text?: string; HTML?: string };
    expect(message.Text ?? message.HTML ?? "").toMatch(/E2E Сертификати Обект|изтича|договор/i);

    const evidence = path.resolve(repoRoot(), "docs/evidence/task-20");
    mkdirSync(evidence, { recursive: true });
    writeFileSync(
      path.join(evidence, "mail-agreement-client.html"),
      message.HTML ?? message.Text ?? "",
    );

    const no = await fetch(
      `http://127.0.0.1:8025/api/v1/search?query=${encodeURIComponent(NOTIFY_NO)}`,
    );
    const noBody = (await no.json()) as { messages?: unknown[] };
    expect(noBody.messages ?? []).toHaveLength(0);

    await login(page, ADMIN.email, ADMIN.password);
    await page.goto("/notifications");
    const cell = page.getByTestId("summary-client-AGREEMENT_EXPIRING");
    await expect(cell).toBeVisible();
    await expect(cell).not.toHaveText("0");
    console.log("CLIENT_EMAIL=1");
  });
});
