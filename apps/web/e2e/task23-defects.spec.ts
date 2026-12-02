import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 23 defect reproduction (D3 batch due months, D4 subscription vs visits,
 * D7 debit note as its own outstanding row, D9 client issue data, D24 agreement
 * service types, D26 notification sweep, D29 revenue by site/area snapshot,
 * T23-E2E-AUTH-ME-502 connection banner). Uses the fixtures from
 * apps/api/scripts/seed-e2e-users.ts (tag __e2e_task23_v1__):
 *   area «Я Task23 E2E Район», batch month 2026-08
 *   «Дължим обект»   QUARTERLY from 2026-02-01 → due 02/05/08/11, 3 free visits in 2026-08
 *                    + the 08-25 visit already billed on ISSUED 0000009301
 *   «Недължим обект» QUARTERLY from 2026-03-01 → due 03/06/09/12
 *   0000009301 INVOICE 120.00 (site+area) · 0000009302 DEBIT_NOTE 6.00 on it ·
 *   0000009303 INVOICE 60.00 with site_id NULL
 *   client «E2E T23 Непълен клиент» (no address / MOL)
 *   SMS + FOOD_SAMPLING agreements · cert +7d/+14d and agreement +14d (EXACT thresholds)
 * Mutating flows create their own documents; the seed resets the fixtures on every run.
 */

const execFileAsync = promisify(execFile);

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };

const T23_AREA = "Я Task23 E2E Район";
const T23_CLIENT = "E2E T23 Клиент";
const T23_INCOMPLETE_CLIENT = "E2E T23 Непълен клиент";
const SITE_DUE = "E2E T23 Дължим обект";
const SITE_NOT_DUE = "E2E T23 Недължим обект";
const BATCH_MONTH = "2026-08";

type InvoiceDetail = {
  id: string;
  number: string | null;
  status: string;
  grossAmount: string;
  lines: Array<{ description: string; lineTotal: string }>;
};

type BatchBody = {
  created: number;
  skipped: number;
  createdIds?: string[];
  createdItems?: Array<{ invoiceId?: string; siteId: string; siteName?: string }>;
  dueSkipped?: Array<{ siteId: string; reason: string; siteName?: string }>;
};

type OutstandingRow = {
  invoiceId: string;
  number: string;
  grossAmount: string;
  outstanding: string;
  documentType: "INVOICE" | "DEBIT_NOTE";
  referencesInvoiceId: string | null;
};

type RevenueGroup = { groupKey: string; groupLabel: string; grossAmount: string };

type NotificationItem = { kind: string; thresholdDay: number };

function repoRoot(): string {
  return process.cwd().endsWith("/apps/web")
    ? process.cwd().slice(0, -"/apps/web".length)
    : process.cwd();
}

async function runApiScript(script: string, ...args: string[]): Promise<string> {
  const { stdout, stderr } = await execFileAsync(
    "pnpm",
    ["--filter", "@ddcrm/api", "exec", "tsx", script, ...args],
    { cwd: repoRoot(), env: process.env, maxBuffer: 16 * 1024 * 1024 },
  );
  return `${stdout}${stderr}`;
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function t23AreaId(page: Page): Promise<string> {
  // ADMIN lists inactive e2e leftover areas first; search by name so we don't
  // miss «Я Task23…» past pageSize=100.
  const res = await page.request.get(
    `/api/areas?page=1&pageSize=20&search=${encodeURIComponent("Task23")}`,
  );
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { items: Array<{ id: string; name: string }> };
  const area = body.items.find((a) => a.name === T23_AREA);
  if (!area) throw new Error(`Area «${T23_AREA}» not found — run seed-e2e-users.ts`);
  return area.id;
}

async function findClientId(page: Page, name: string): Promise<string> {
  const res = await page.request.get(
    `/api/clients?page=1&pageSize=20&search=${encodeURIComponent(name)}`,
  );
  expect(res.ok()).toBeTruthy();
  const body = (await res.json()) as { items: Array<{ id: string; name: string }> };
  const hit = body.items.find((c) => c.name === name);
  if (!hit) throw new Error(`Client «${name}» not found — run seed-e2e-users.ts`);
  return hit.id;
}

async function outstandingRows(page: Page): Promise<OutstandingRow[]> {
  const res = await page.request.get("/api/invoices/outstanding?page=1&pageSize=100");
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { items: OutstandingRow[] }).items;
}

async function revenueGroups(
  page: Page,
  groupBy: "SITE" | "AREA",
): Promise<RevenueGroup[]> {
  const res = await page.request.get(
    `/api/reports/REVENUE?groupBy=${groupBy}&from=2026-08-01&to=2026-08-31&pageSize=100`,
  );
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { items: RevenueGroup[] }).items;
}

test.describe("Task 23 defects", () => {
  // Playwright requires the fixtures arg; we only need testInfo here.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name === "phone-390",
      "intentional: mutating defect flows run once on desktop",
    );
  });

  test.use({
    consoleGuard: {
      allowApiFailures: [
        { status: 400, url: /\/api\/agreements/ },
        { status: 422, url: /\/api\/invoices/ },
        { status: 502, url: /\/api\/auth\/me/ },
      ],
    },
  });

  // -------------------------------------------------------------------------
  // D3 + D4 share one batch run (serial): the drawer creates the draft, D4 inspects it.
  // -------------------------------------------------------------------------
  test.describe.serial("D3 / D4 batch invoicing", () => {
    let draftId = "";

    test("D3: batch bills only due months — quarterly site is NOT_DUE in a non-due month", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await login(page);
      const areaId = await t23AreaId(page);

      // API dry runs: the two quarterly sites are due in complementary months.
      const preview = async (month: string): Promise<BatchBody> => {
        const res = await page.request.post("/api/invoices/batch", {
          data: { month, areaId, dryRun: true },
        });
        expect(res.status()).toBe(201);
        return (await res.json()) as BatchBody;
      };
      const sep = await preview("2026-09"); // «Недължим» due (03/06/09/12), «Дължим» not
      expect(sep.created).toBe(1);
      expect(sep.dueSkipped).toHaveLength(1);
      expect(sep.dueSkipped![0]).toMatchObject({ reason: "NOT_DUE", siteName: SITE_DUE });
      const oct = await preview("2026-10"); // neither due
      expect(oct.created).toBe(0);
      expect(oct.dueSkipped!.map((d) => d.reason)).toEqual(["NOT_DUE", "NOT_DUE"]);

      // UI: 2026-08 → «Дължим» is created, «Недължим» is skipped with the reason.
      await page.goto("/invoices");
      await page.getByTestId("batch-invoicing-open").click();
      await expect(page.getByTestId("batch-drawer")).toBeVisible();
      await page.getByTestId("batch-month").fill(BATCH_MONTH);
      await page.getByTestId("batch-area").selectOption({ label: T23_AREA });

      await page.getByTestId("batch-preview").click();
      await expect(page.getByTestId("batch-plan")).toContainText(
        "План: 1 за създаване, 1 пропуснати.",
      );

      const created = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/invoices/batch") &&
          r.request().method() === "POST" &&
          (r.request().postDataJSON() as { dryRun?: boolean }).dryRun === false,
      );
      await page.getByTestId("batch-create").click();
      const createdRes = await created;
      expect(createdRes.status()).toBe(201);
      const body = (await createdRes.json()) as BatchBody;
      expect(body.created).toBe(1);
      expect(body.dueSkipped).toHaveLength(1);
      expect(body.dueSkipped![0]).toMatchObject({ reason: "NOT_DUE", siteName: SITE_NOT_DUE });
      draftId = body.createdIds![0]!;

      await expect(page.getByTestId("batch-result-created")).toContainText("Създадени: 1");
      await expect(page.getByTestId("batch-created-list")).toContainText(
        `${T23_CLIENT} — ${SITE_DUE}`,
      );
      const skipped = page.getByTestId("batch-result-skipped");
      await expect(skipped).toContainText("Пропуснати: 1");
      await expect(skipped).toContainText(SITE_NOT_DUE);
      await expect(skipped).toContainText("Месецът не е дължим");
      // Never leaks raw ids into the main result lists.
      await expect(page.getByTestId("batch-created-list")).not.toContainText(draftId);
    });

    test("D4: the draft is the subscription only — month visits are linked, not billed", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      expect(draftId, "D3 must run first (serial)").not.toBe("");
      await login(page);

      const detail = (await (
        await page.request.get(`/api/invoices/${draftId}`)
      ).json()) as InvoiceDetail;
      expect(detail.status).toBe("DRAFT");
      expect(detail.number).toBeNull();
      expect(detail.lines).toHaveLength(1);
      expect(detail.lines[0]!.description).toMatch(/^Абонамент 2026-08/);
      expect(detail.lines[0]!.lineTotal).toBe("90.00");
      expect(detail.grossAmount).toBe("108.00"); // 90.00 + 20% VAT, no +50.00 per visit

      const probe = JSON.parse(
        (await runApiScript("scripts/probe-e2e-task23.ts", draftId))
          .trim()
          .split("\n")
          .filter((l) => l.startsWith("{"))
          .at(-1) ?? "{}",
      ) as {
        linkedVisitDates: string[];
        lineCount: number;
        billedVisit: Array<{ number: string | null; status: string }>;
      };
      // 3 free ACTIVE visits of 2026-08; the 08-25 visit stays on ISSUED 9301.
      expect(probe.linkedVisitDates).toEqual(["2026-08-05", "2026-08-12", "2026-08-20"]);
      expect(probe.lineCount).toBe(1);
      expect(probe.billedVisit).toEqual([{ invoiceId: expect.any(String), number: "0000009301", status: "ISSUED" }]);

      await page.goto(`/invoices/${draftId}`);
      await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("invoice-totals")).toContainText("108,00");
    });
  });

  // -------------------------------------------------------------------------
  // D7
  // -------------------------------------------------------------------------
  test("D7: a 6.00 debit note is its own outstanding row; the invoice row stays 120.00", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);

    const rows = await outstandingRows(page);
    const invoice = rows.find((r) => r.number === "0000009301");
    const debit = rows.find((r) => r.number === "0000009302");
    expect(invoice, "0000009301 in outstanding").toBeTruthy();
    expect(debit, "0000009302 in outstanding").toBeTruthy();
    expect(invoice).toMatchObject({ documentType: "INVOICE", grossAmount: "120.00", outstanding: "120.00" });
    expect(debit).toMatchObject({
      documentType: "DEBIT_NOTE",
      outstanding: "6.00",
      referencesInvoiceId: invoice!.invoiceId,
    });

    await page.goto("/payments");
    await expect(page.getByTestId("payments-outstanding")).toBeVisible({ timeout: 15_000 });
    // Fixtures are due 2027-12-31: narrow the list so both rows are on page 1.
    await page.locator("#pay-from").fill("2027-12-31");
    await page.locator("#pay-to").fill("2027-12-31");

    const invoiceRow = page.getByTestId("outstanding-row-0000009301");
    const debitRow = page.getByTestId("outstanding-row-0000009302");
    await expect(invoiceRow).toBeVisible({ timeout: 15_000 });
    await expect(debitRow).toBeVisible();
    await expect(invoiceRow).toContainText("120,00");
    await expect(invoiceRow).not.toContainText("126,00");
    await expect(debitRow).toContainText("6,00");
  });

  // -------------------------------------------------------------------------
  // D9
  // -------------------------------------------------------------------------
  test("D9: issue is blocked until the client has address and MOL; then it succeeds", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await login(page);
    const clientId = await findClientId(page, T23_INCOMPLETE_CLIENT);
    const line = { description: "E2E D9", quantity: "1", unitPrice: "10.00", vatRate: "20" };

    const createDraft = async (): Promise<string> => {
      const res = await page.request.post("/api/invoices", { data: { clientId, lines: [line] } });
      expect(res.status()).toBe(201);
      return ((await res.json()) as { id: string }).id;
    };

    // API contract: 422 + details.missing (snake_case), draft untouched.
    const apiDraft = await createDraft();
    const blocked = await page.request.post(`/api/invoices/${apiDraft}/issue`, { data: {} });
    expect(blocked.status()).toBe(422);
    const blockedBody = (await blocked.json()) as {
      code: string;
      details?: { missing?: string[] };
    };
    expect(blockedBody.code).toBe("CLIENT_ISSUE_DATA_INCOMPLETE");
    expect(blockedBody.details?.missing).toEqual(["registered_address", "mol"]);
    const still = (await (
      await page.request.get(`/api/invoices/${apiDraft}`)
    ).json()) as InvoiceDetail;
    expect(still.status).toBe("DRAFT");
    expect(still.number).toBeNull();

    // UI: the issue dialog reports the Bulgarian message and the draft stays a draft.
    const uiDraft = await createDraft();
    await page.goto(`/invoices/${uiDraft}`);
    await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("invoice-issue-open").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Издай" }).click();
    await expect(page.getByText("Липсват данни на клиента за издаване на фактура")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("invoice-issued-banner")).toHaveCount(0);

    // Fill the client card through the API (the form is covered by client e2e specs).
    const patch = await page.request.patch(`/api/clients/${clientId}`, {
      data: { registeredAddress: "гр. Варна, ул. Тест 5", legalRepresentative: "Петър Петров" },
    });
    expect(patch.status(), await patch.text()).toBe(200);

    // Reload (fresh dialog state) and issue through the UI.
    await page.goto(`/invoices/${uiDraft}`);
    await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("invoice-issue-open").click();
    const issueResp = page.waitForResponse(
      (r) => r.url().includes(`/api/invoices/${uiDraft}/issue`) && r.request().method() === "POST",
    );
    await page.getByRole("alertdialog").getByRole("button", { name: "Издай" }).click();
    expect((await issueResp).status()).toBe(200);
    await expect(page.getByTestId("invoice-issued-banner")).toBeVisible({ timeout: 15_000 });
    const issued = (await (
      await page.request.get(`/api/invoices/${uiDraft}`)
    ).json()) as InvoiceDetail;
    expect(issued.status).toBe("ISSUED");
    expect(issued.number).toMatch(/^\d{10}$/);
  });

  // -------------------------------------------------------------------------
  // D24
  // -------------------------------------------------------------------------
  test("D24: agreements use SMS / FOOD_SAMPLING / OTHER; the service filter works; legacy values are rejected", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);

    // API: legacy ServiceType values are no longer valid for agreements.
    const clientId = await findClientId(page, T23_CLIENT);
    for (const legacy of ["INSECT_CONTROL", "RODENT_CONTROL", "DISINFECTION"]) {
      const bad = await page.request.post("/api/agreements", {
        data: {
          clientId,
          serviceType: legacy,
          signedAt: "2026-01-01",
          expiresAt: "2028-01-01",
          contractValue: "1.00",
        },
      });
      expect(bad.status(), legacy).toBe(400);
      expect(((await bad.json()) as { code: string }).code).toBe("VALIDATION_FAILED");
    }

    await page.goto("/agreements");
    await expect(page.getByTestId("agreements-page")).toBeVisible({ timeout: 15_000 });

    // Scope to the T23 client so expiresAt-asc pagination cannot hide the fixture.
    const clientFilter = page.getByTestId("agreements-filter-client").getByRole("combobox");
    await clientFilter.click();
    await clientFilter.fill(T23_CLIENT);
    await page.getByRole("option", { name: new RegExp(T23_CLIENT) }).click();

    const pick = async (option: string) => {
      await page.getByTestId("agreements-filter-service").click();
      await page.getByRole("option", { name: option, exact: true }).click();
    };

    await pick("СЖП");
    const sms = page.getByTestId("agreement-service-type");
    await expect(sms.first()).toHaveText("СЖП", { timeout: 15_000 });
    const smsTexts = await sms.allTextContents();
    expect(smsTexts.length).toBeGreaterThan(0);
    expect(new Set(smsTexts)).toEqual(new Set(["СЖП"]));
    await expect(page.getByTestId(/^agreement-row-/).filter({ hasText: T23_CLIENT }).first()).toBeVisible();

    await pick("Вземане на проби от храна");
    await expect(sms.first()).toHaveText("Вземане на проби от храна", { timeout: 15_000 });
    const foodTexts = await sms.allTextContents();
    expect(new Set(foodTexts)).toEqual(new Set(["Вземане на проби от храна"]));
    await expect(page.getByTestId(/^agreement-row-/).filter({ hasText: T23_CLIENT }).first()).toBeVisible();

    await pick("Друго");
    // No OTHER agreement is seeded for the main fixture; the list shows only OTHER rows (or none).
    const otherTexts = await sms.allTextContents();
    for (const text of otherTexts) expect(text).toBe("Друго");
  });

  // -------------------------------------------------------------------------
  // D29
  // -------------------------------------------------------------------------
  test("D29: revenue groups by site and area from the invoice snapshot; no-site invoices fall into «—»", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);

    // API (the contract): 9301 120.00 (site+area), 9303 60.00 + debit 9302 6.00 without site.
    const bySite = await revenueGroups(page, "SITE");
    expect(bySite.find((g) => g.groupLabel === SITE_DUE)?.grossAmount).toBe("120.00");
    const noSite = bySite.find((g) => g.groupLabel === "—");
    expect(noSite, "«—» group").toBeTruthy();
    expect(Number(noSite!.grossAmount)).toBeGreaterThanOrEqual(66);
    const byArea = await revenueGroups(page, "AREA");
    expect(byArea.find((g) => g.groupLabel === T23_AREA)?.grossAmount).toBe("120.00");
    expect(byArea.some((g) => g.groupLabel === "—")).toBe(true);

    // UI
    await page.goto("/reports/revenue");
    await expect(page.getByTestId("report-page-REVENUE")).toBeVisible({ timeout: 15_000 });
    await page.locator("#report-from").fill("2026-08-01");
    await page.locator("#report-to").fill("2026-08-31");

    await page.getByTestId("report-filter-groupby").click();
    await page.getByRole("option", { name: "По обект" }).click();
    const table = page.getByTestId("report-table");
    const dueRow = table.getByRole("row").filter({ hasText: SITE_DUE });
    await expect(dueRow).toBeVisible({ timeout: 15_000 });
    await expect(dueRow).toContainText("120,00");
    await expect(table.getByRole("row").filter({ hasText: "—" }).first()).toBeVisible();
    await expect(page.getByTestId("report-no-site-note")).toBeVisible();

    await page.getByTestId("report-filter-groupby").click();
    await page.getByRole("option", { name: "По район" }).click();
    const areaRow = table.getByRole("row").filter({ hasText: T23_AREA });
    await expect(areaRow).toBeVisible({ timeout: 15_000 });
    await expect(areaRow).toContainText("120,00");
  });

  // -------------------------------------------------------------------------
  // D26
  // -------------------------------------------------------------------------
  test("D26: «Изпълни сега» creates notifications at the exact 7/14-day thresholds and is idempotent", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    // Earlier specs may have swept already: reset the sweep fixtures (cert +7d/+14d,
    // agreement +14d at the EXACT EXPIRY_THRESHOLD_DAYS) and their dedup rows.
    await runApiScript("scripts/seed-e2e-users.ts");
    await login(page);

    await page.goto("/settings/notifications");
    await expect(page.getByTestId("notifications-sweep-panel")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("notifications-sweep-schedule")).toContainText("07:00");
    await expect(page.getByTestId("notifications-sweep-schedule")).toContainText("София");

    const sweepResp = page.waitForResponse(
      (r) => r.url().includes("/api/notifications/sweep") && r.request().method() === "POST",
    );
    await page.getByTestId("notifications-sweep-run").click();
    expect((await sweepResp).status()).toBe(200);

    const created = page.getByTestId("notifications-sweep-created");
    await expect(created).toBeVisible({ timeout: 30_000 });
    const firstCount = Number(/(\d+)/.exec((await created.textContent()) ?? "")?.[1] ?? "0");
    // 2 certificates + 1 agreement, at least one recipient each.
    expect(firstCount).toBeGreaterThanOrEqual(3);
    const byKind = page.getByTestId("notifications-sweep-by-kind");
    await expect(byKind).toContainText("Здравен сертификат изтича");
    await expect(byKind).toContainText("Договор изтича");
    await expect(page.getByTestId("notifications-sweep-emails")).toBeVisible();

    // The bell's list carries the exact threshold days (7 and 14, never "6").
    const mine = async (kind: string): Promise<NotificationItem[]> => {
      const res = await page.request.get(`/api/notifications/me?pageSize=100&kind=${kind}`);
      expect(res.ok()).toBeTruthy();
      return ((await res.json()) as { items: NotificationItem[] }).items;
    };
    const certDays = new Set((await mine("CERTIFICATE_EXPIRING")).map((n) => n.thresholdDay));
    expect(certDays.has(7)).toBe(true);
    expect(certDays.has(14)).toBe(true);
    expect(certDays.has(6)).toBe(false);
    const agreementDays = new Set((await mine("AGREEMENT_EXPIRING")).map((n) => n.thresholdDay));
    expect(agreementDays.has(14)).toBe(true);

    // Second run: everything is deduplicated.
    const second = page.waitForResponse(
      (r) => r.url().includes("/api/notifications/sweep") && r.request().method() === "POST",
    );
    await page.getByTestId("notifications-sweep-run").click();
    expect((await second).status()).toBe(200);
    await expect(created).toContainText("Създадени известия: 0", { timeout: 30_000 });
  });

  // -------------------------------------------------------------------------
  // T23-E2E-AUTH-ME-502
  // -------------------------------------------------------------------------
  test("T23-E2E-AUTH-ME-502: /auth/me returning 502 on a cold load shows the connection banner and recovers", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);

    let blocked = true;
    await page.route("**/api/auth/me", async (route) => {
      if (!blocked) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ message: "Bad Gateway" }),
      });
    });

    // Full navigation = cold load (no cached user): the shell holds on the banner.
    await page.goto("/clients");
    await expect(page.getByTestId("connection-banner")).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/\/login/);

    // API comes back: the next 5s re-check clears the banner and renders the page.
    blocked = false;
    await expect(page.getByTestId("connection-banner")).toHaveCount(0, { timeout: 20_000 });
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Клиенти" }).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});
