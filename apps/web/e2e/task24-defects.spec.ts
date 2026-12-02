import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 24 defect reproduction (web layer). Fixtures come from
 * apps/api/scripts/lib/task24-seed.ts (tag __e2e_task24_v1__, seeded by
 * seed-e2e-users.ts):
 *   area «Я Task24 E2E Район», client «E2E T24 Клиент» (sites «… Обект пакет» / «… Обект доклад»)
 *   aging invoices 0000009401–9405 (not_due, 0_30, 31_60, 61_90, 90_plus)
 *   one 50.00 cash handover of «E2E Field» (reversal row cleared on every seed run)
 *   agreements EXPIRING (+20d) / RENEWED / far ACTIVE, food schedules due (−5d) / not due (+40d)
 *
 * Covers D8, D12, D14, D15, D16, D18, D19, D20, D21, D23, D25, D27, D28, D30, D31, D32
 * and the UI-visible parking items (2: «Без имейли»; 1 is API-only, see task24-defects API spec).
 * Mutating flows run once on the desktop project; read-only responsive checks resize the viewport.
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };
const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };

const T24_CLIENT = "E2E T24 Клиент";
const T24_AREA = "Я Task24 E2E Район";
const T24_SITE_BATCH = "E2E T24 Обект пакет";
const T24_SITE_REPORT = "E2E T24 Обект доклад";
const TAG = "__e2e_task24_v1__";

type Creds = { email: string; password: string };

async function login(page: Page, who: Creds = ADMIN) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(who.email);
  await page.getByLabel("Парола", { exact: true }).fill(who.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function pdfText(bytes: Buffer): Promise<string> {
  // unpdf lives in apps/api; resolve it from there (no new web dependency).
  const apiRequire = createRequire(path.resolve(process.cwd(), "../api/package.json"));
  const unpdf = (await import(pathToFileURL(apiRequire.resolve("unpdf")).href)) as {
    extractText: (
      doc: unknown,
      opts: { mergePages: true },
    ) => Promise<{ text: string | string[] }>;
    getDocumentProxy: (data: Uint8Array) => Promise<unknown>;
  };
  const doc = await unpdf.getDocumentProxy(new Uint8Array(bytes));
  const { text } = await unpdf.extractText(doc, { mergePages: true });
  return (Array.isArray(text) ? text.join(" ") : text).replace(/\s+/g, " ");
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
  clientId: string;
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

function bg(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

test.describe("Task 24 defects", () => {
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name === "phone-390",
      "intentional: mutating defect flows run once on desktop (responsive checks resize the viewport)",
    );
  });

  test.use({
    consoleGuard: {
      allowApiFailures: [
        { status: 400, url: /\/api\/(invoices|visits|cash-handovers)/ },
        { status: 409, url: /\/api\/(cash-handovers|invoices)/ },
        { status: 422, url: /\/api\/invoices/ },
        { status: 502, url: /\/api\/auth\/me/ },
      ],
      allowConsole: [/_leaflet_pos/],
    },
  });

  // -------------------------------------------------------------------------
  // D8 — only 0 / 9 / 20 % VAT
  // -------------------------------------------------------------------------
  test("D8: the API rejects a 7% line (422 INVALID_VAT_RATE); the form only offers 0 / 9 / 20 %", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, OFFICE);
    const clientId = await t24ClientId(page);

    const bad = await page.request.post("/api/invoices", {
      data: {
        clientId,
        lines: [
          { description: "E2E T24 D8", quantity: "1", unitPrice: "10.00", vatRate: "7" },
        ],
      },
    });
    expect(bad.status()).toBe(422);
    expect(((await bad.json()) as { code: string }).code).toBe("INVALID_VAT_RATE");

    const ok = await page.request.post("/api/invoices", {
      data: {
        clientId,
        notes: TAG,
        lines: [
          { description: "E2E T24 D8", quantity: "1", unitPrice: "10.00", vatRate: "20" },
        ],
      },
    });
    expect(ok.status()).toBe(201);
    const draft = (await ok.json()) as { id: string };

    const patch = await page.request.patch(`/api/invoices/${draft.id}`, {
      data: {
        lines: [
          { description: "E2E T24 D8", quantity: "1", unitPrice: "10.00", vatRate: "10" },
        ],
      },
    });
    expect(patch.status()).toBe(422);
    expect(((await patch.json()) as { code: string }).code).toBe("INVALID_VAT_RATE");

    await page.goto(`/invoices/${draft.id}`);
    await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("invoice-line-vat").first().click();
    const options = page.getByRole("option");
    await expect(options).toHaveCount(3);
    await expect(options.nth(0)).toHaveText("20%");
    await expect(options.nth(1)).toHaveText("9%");
    await expect(options.nth(2)).toHaveText("0%");
    await page.keyboard.press("Escape");
  });

  // -------------------------------------------------------------------------
  // D12 — invoice PDF: dd.mm.yyyy due date + payment method
  // -------------------------------------------------------------------------
  test("D12: the invoice PDF prints «Дата на падеж» as dd.mm.yyyy (no ISO dates) and the payment method", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, OFFICE);
    const inv = await agingInvoice(page, "0000009402");
    const detail = await getJson<{ dueDate: string }>(page, `/api/invoices/${inv.id}`);
    const pdf = await page.request.get(`/api/invoices/${inv.id}/pdf?copy=0`);
    expect(pdf.status()).toBe(200);
    const text = await pdfText(await pdf.body());
    expect(text).toContain(`Дата на падеж: ${bg(detail.dueDate)}`);
    expect(text).toContain("Начин на плащане: Банков превод");
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  // -------------------------------------------------------------------------
  // D14 + D15 + D16 — «НЕОТ/ПОТ» copy, points input, «Райони», date input
  // -------------------------------------------------------------------------
  test("D14/D15: site drawer shows «НЕОТ/ПОТ» without developer text; the points input accepts 05→5, 0 and empty", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, ADMIN);
    await page.goto("/sites");
    await page.getByRole("button", { name: "Нов обект" }).click();
    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();

    const section = drawer.getByTestId("site-monitoring-section");
    await expect(section).toContainText("НЕОТ/ПОТ");
    await expect(section).not.toContainText("PATCH");
    await expect(section).not.toContainText("/api/");
    await expect(section).not.toContainText("reconcile");
    await expect(section).not.toContainText("NEOT");
    await expect(drawer.getByText("Брой точки (НЕОТ/ПОТ)")).toBeVisible();

    const points = drawer.getByTestId("site-monitoring-count");
    await expect(points).toHaveAttribute("inputmode", "numeric");
    await expect(points).toHaveValue("0");

    // Cursor at the end of the default "0": typing 5 must give 5, not "05" stuck at 0.
    await points.click();
    await points.press("End");
    await points.pressSequentially("5");
    await expect(points).toHaveValue("5");

    // Empty is allowed while editing.
    await points.fill("");
    await expect(points).toHaveValue("");

    // "0" is a legal count, leading zeros collapse, non-digits are dropped.
    await points.pressSequentially("0");
    await expect(points).toHaveValue("0");
    await points.fill("");
    await points.pressSequentially("007");
    await expect(points).toHaveValue("7");
    await points.fill("");
    await points.pressSequentially("1a2");
    await expect(points).toHaveValue("12");
    await expect(section).toContainText("Точки НЕОТ/ПОТ — 12");
  });

  test("D14/D16: «Район/Райони» everywhere (no «Зона/Зони»); html lang=bg; date field is the masked DateInput", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, ADMIN);

    await page.goto("/month");
    await expect(page.getByTestId("month-page")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("combobox", { name: "Район" })).toBeVisible();
    const body = (await page.locator("body").innerText()).toLowerCase();
    expect(body).not.toContain("зона");
    expect(body).not.toContain("зони");
    await page.getByRole("combobox", { name: "Район" }).click();
    await expect(page.getByRole("option", { name: "Всички райони" })).toBeVisible();
    await page.keyboard.press("Escape");

    // D16 approach: html lang="bg" + masked text DateInput (дд/мм/гггг) with a native
    // <input type="date" lang="bg"> picker behind the calendar button — no browser-locale text.
    await expect(page.locator("html")).toHaveAttribute("lang", "bg");
    await page.goto("/visits");
    const from = page.getByTestId("visits-filter-from");
    await expect(from).toHaveAttribute("placeholder", "дд/мм/гггг");
    await from.fill("15/11/2026");
    await from.press("Tab");
    await expect(from).toHaveValue("15/11/2026");
    await expect(page).toHaveURL(/from=2026-11-15/);
    const picker = from.locator("xpath=..").locator('input[type="date"]');
    await expect(picker).toHaveAttribute("lang", "bg");
    await expect(picker).toHaveValue("2026-11-15");
  });

  // -------------------------------------------------------------------------
  // D18 — LEAD = FIELD only; additional employees = FIELD + OFFICE
  // -------------------------------------------------------------------------
  test("D18: visit form — lead picker lists FIELD users only; additional employees are FIELD + OFFICE", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, ADMIN);

    const users = (
      await getJson<{
        items: Array<{ id: string; name: string; role: string; isActive: boolean }>;
      }>(page, "/api/users?page=1&pageSize=100&isActive=true")
    ).items;
    const fieldNames = users.filter((u) => u.role === "FIELD").map((u) => u.name);
    const officeNames = users.filter((u) => u.role === "OFFICE").map((u) => u.name);
    const adminNames = users.filter((u) => u.role === "ADMIN").map((u) => u.name);
    expect(fieldNames).toContain("E2E Field");
    expect(officeNames).toContain("E2E Office");

    const sites = await getJson<{ items: Array<{ id: string; name: string }> }>(
      page,
      `/api/sites?page=1&pageSize=20&search=${encodeURIComponent(T24_SITE_REPORT)}`,
    );
    const site = sites.items.find((s) => s.name === T24_SITE_REPORT)!;
    expect(site).toBeTruthy();

    await page.goto(`/visits/new?siteId=${site.id}`);
    const lead = page.getByTestId("visit-lead");
    await expect(lead).toBeVisible({ timeout: 15_000 });

    // ADMIN is not FIELD → no default lead: saving without one is blocked.
    await page.getByTestId("visit-amount").fill("10");
    await page.getByRole("button", { name: "Запази", exact: true }).click();
    await expect(
      page.getByText("Трябва да има точно един водещ служител."),
    ).toBeVisible();

    await lead.click();
    const leadOptions = await page.getByRole("option").allInnerTexts();
    expect([...leadOptions].sort()).toEqual([...fieldNames].sort());
    for (const name of [...officeNames, ...adminNames]) {
      expect(leadOptions).not.toContain(name);
    }
    await page.getByRole("option", { name: "E2E Field", exact: true }).click();

    const assistants = page.getByTestId("visit-assistants");
    await expect(assistants.getByText("E2E Office", { exact: true })).toBeVisible();
    await expect(assistants.getByText("E2E Field Two", { exact: true })).toBeVisible();
    for (const name of adminNames) {
      await expect(assistants.getByText(name, { exact: true })).toHaveCount(0);
    }
    // The chosen lead is not offered again as an additional employee.
    await expect(assistants.getByText("E2E Field", { exact: true })).toHaveCount(0);

    await assistants.getByText("E2E Office", { exact: true }).click();
    const created = page.waitForResponse(
      (r) => r.url().endsWith("/api/visits") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Запази", exact: true }).click();
    const res = await created;
    expect(res.status()).toBe(201);
    const visit = (await res.json()) as {
      id: string;
      employees: Array<{ fullName: string; role: string }>;
    };
    expect(visit.employees.find((e) => e.role === "LEAD")?.fullName).toBe("E2E Field");
    expect(visit.employees.find((e) => e.role === "ASSIST")?.fullName).toBe("E2E Office");

    // Keep the shared fixture stable: cancel the visit we just created.
    const cancel = await page.request.post(`/api/visits/${visit.id}/cancel`, {
      data: { cancelReason: "E2E Task 24 cleanup" },
    });
    expect(cancel.ok()).toBeTruthy();
  });

  // -------------------------------------------------------------------------
  // D19 — invoice list: client / status / type / period filters, «Кредитно»/«Дебитно» tag
  // -------------------------------------------------------------------------
  test("D19: invoice list filters by client and type; debit rows carry a muted «Дебитно» tag", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, OFFICE);
    const clientId = await t24ClientId(page);

    // One debit note on a T24 invoice (reused on later runs).
    let debits = await t24Invoices(page, "&type=DEBIT_NOTE");
    if (debits.length === 0) {
      const parent = await agingInvoice(page, "0000009403");
      const res = await page.request.post(`/api/invoices/${parent.id}/debit-note`, {
        data: {
          referencesInvoiceId: parent.id,
          reason: "E2E Task 24 доплащане",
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
      expect(res.status()).toBe(201);
      debits = await t24Invoices(page, "&type=DEBIT_NOTE");
    }
    expect(debits.length).toBeGreaterThan(0);
    const debitNumber = debits[0]!.number!;

    // Drive the filters through the UI: client SearchSelect → type select.
    await page.goto("/invoices");
    const clientFilter = page.getByTestId("invoices-filter-client").getByRole("combobox");
    await clientFilter.click();
    await clientFilter.fill("E2E T24");
    await page.getByRole("option", { name: new RegExp(T24_CLIENT) }).click();
    await expect(page).toHaveURL(new RegExp(`clientId=${clientId}`));

    await page.getByTestId("invoices-filter-type").click();
    await page.getByRole("option", { name: "Дебитни известия" }).click();
    await expect(page).toHaveURL(/type=DEBIT_NOTE/);

    const debitRow = page.getByRole("row", { name: new RegExp(debitNumber) });
    await expect(debitRow).toBeVisible({ timeout: 15_000 });
    await expect(debitRow.getByTestId("invoice-doc-tag")).toHaveText("Дебитно");
    await expect(page.getByRole("row", { name: /0000009401/ })).toHaveCount(0);

    // Status + type + period are deep-linkable and reflected in the controls.
    await page.goto(
      `/invoices?clientId=${clientId}&type=INVOICE&status=ISSUED&from=2020-01-01&to=2030-12-31`,
    );
    await expect(page.getByTestId("invoices-filter-type")).toContainText("Фактури");
    await expect(page.getByTestId("invoices-filter-status")).toContainText("Издадени");
    await expect(page.getByTestId("invoices-filter-from")).toHaveValue("01/01/2020");
    await expect(page.getByRole("row", { name: /0000009401/ })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("invoice-doc-tag")).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // D20 — issued invoice at < 1000px
  // -------------------------------------------------------------------------
  test("D20: issued invoice below 1000px stacks the header and hides qty / unit / VAT behind «Покажи детайли»", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, OFFICE);
    const inv = await agingInvoice(page, "0000009402");

    await page.setViewportSize({ width: 800, height: 900 });
    await page.goto(`/invoices/${inv.id}`);
    await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });

    const title = page.locator("h1").first();
    const pdfButton = page.getByTestId("invoice-pdf-original");
    const titleBox = (await title.boundingBox())!;
    const buttonBox = (await pdfButton.boundingBox())!;
    expect(buttonBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1); // stacked below
    // No horizontal page scroll.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    const qty = page.getByRole("columnheader", { name: "Количество" });
    const unit = page.getByRole("columnheader", { name: "Ед. цена" });
    const vat = page.getByRole("columnheader", { name: "ДДС %" });
    await expect(page.getByRole("columnheader", { name: "Описание" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Сума" })).toBeVisible();
    for (const header of [qty, unit, vat]) await expect(header).toBeHidden();

    const toggle = page.getByTestId("invoice-lines-details-toggle");
    await expect(toggle).toHaveText("Покажи детайли");
    await toggle.click();
    for (const header of [qty, unit, vat]) await expect(header).toBeVisible();
    await expect(toggle).toHaveText("Скрий детайли");

    // Desktop width: all columns are visible and the toggle is gone.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(toggle).toBeHidden();
    for (const header of [qty, unit, vat]) await expect(header).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // D21 — dirty drawer guard
  // -------------------------------------------------------------------------
  test("D21: an outside click closes a pristine drawer but not a dirty one; X still closes it", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, ADMIN);
    await page.goto("/clients");

    // Pristine: outside click closes.
    await page.getByRole("button", { name: "Нов клиент" }).click();
    let drawer = page.getByRole("dialog", { name: "Нов клиент" });
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("drawer-dirty-hint")).toHaveCount(0);
    await page.mouse.click(8, 400);
    await expect(drawer).toHaveCount(0);

    // Dirty: outside click is ignored and the muted hint is shown.
    await page.getByRole("button", { name: "Нов клиент" }).click();
    drawer = page.getByRole("dialog", { name: "Нов клиент" });
    await drawer.getByRole("textbox").first().fill("Незапазен клиент");
    await expect(page.getByTestId("drawer-dirty-hint")).toHaveText(
      "Затворете с бутона X или Запази",
    );
    await page.mouse.click(8, 400);
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "Затвори" }).click();
    await expect(drawer).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // D23 — global visits list
  // -------------------------------------------------------------------------
  test("D23: «Посещения» nav → paginated list with area / employee / type / status filters; row opens the editor; 390px collapses to site/date/status", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, OFFICE);

    const nav = page.getByRole("navigation", { name: "Основна навигация" });
    await nav.getByRole("link", { name: "Посещения" }).click();
    await expect(page).toHaveURL(/\/visits(\?|$)/);
    await expect(page.getByTestId("visits-page")).toBeVisible();
    await expect(page.getByTestId("visits-table")).toBeVisible({ timeout: 15_000 });

    // Area filter → the two T24 sites with client + area columns.
    await page.getByTestId("visits-filter-area").click();
    await page.getByRole("option", { name: T24_AREA }).click();
    await expect(page).toHaveURL(/areaId=/);
    const batchRow = page.getByRole("row", { name: new RegExp(T24_SITE_BATCH) });
    const reportRow = page.getByRole("row", { name: new RegExp(T24_SITE_REPORT) });
    await expect(batchRow.first()).toBeVisible({ timeout: 15_000 });
    await expect(reportRow.first()).toBeVisible();
    await expect(batchRow.first()).toContainText(T24_CLIENT);
    await expect(batchRow.first()).toContainText(T24_AREA);
    await expect(batchRow.first()).toContainText("Дезинсекция");
    await expect(batchRow.first()).toContainText("E2E Field");
    await expect(batchRow.first().getByTestId("visit-row-status")).toHaveText("Активно");

    // Employee filter (E2E Field Two takes part in none of the T24 visits) and status filter.
    await page.getByTestId("visits-filter-employee").click();
    await page.getByRole("option", { name: "E2E Field Two", exact: true }).click();
    await expect(page.getByTestId("visits-empty")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("visits-filter-employee").click();
    await page.getByRole("option", { name: "Всички служители" }).click();
    await page.getByTestId("visits-filter-status").click();
    await page.getByRole("option", { name: "Анулирано", exact: true }).click();
    await expect(page).toHaveURL(/status=CANCELLED/);
    await page.getByTestId("visits-filter-status").click();
    await page.getByRole("option", { name: "Активно", exact: true }).click();
    await expect(page).toHaveURL(/status=ACTIVE/);
    await page.getByTestId("visits-filter-type").click();
    await page.getByRole("option", { name: "Дератизация" }).click();
    await expect(page).toHaveURL(/treatmentType=RODENT_CONTROL/);
    await expect(page.getByTestId("visits-empty")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("visits-filter-type").click();
    await page.getByRole("option", { name: "Всички видове" }).click();

    // Row click → editor.
    await page
      .getByRole("row", { name: new RegExp(T24_SITE_BATCH) })
      .first()
      .click();
    await expect(page).toHaveURL(/\/visits\/[0-9a-f-]+\/edit/);
    await expect(page.getByTestId("visit-form")).toBeVisible({ timeout: 15_000 });

    // 390px: card list with site / date / status only.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/visits?status=ACTIVE");
    const cards = page.getByTestId("visits-cards");
    await expect(cards).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("table")).toBeHidden();
    const card = cards.locator("li").first();
    await expect(card).toContainText(/\d{2}\.\d{2}\.\d{4}/);
    await expect(card.getByTestId("visit-row-status")).toBeVisible();
    await expect(card).not.toContainText(T24_CLIENT);
    await expect(card).not.toContainText("Дезинсекция");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });

  test("D23: FIELD sees «Посещения» and the global list loads (no siteId required)", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, FIELD);
    const nav = page.getByRole("navigation", { name: "Основна навигация" });
    await expect(nav.getByRole("link", { name: "Посещения" })).toBeVisible();
    const res = page.waitForResponse(
      (r) => r.url().includes("/api/visits?") && r.request().method() === "GET",
    );
    await nav.getByRole("link", { name: "Посещения" }).click();
    expect((await res).status()).toBe(200);
    await expect(page.getByTestId("visits-page")).toBeVisible();
    // FIELD has no area / employee filters.
    await expect(page.getByTestId("visits-filter-area")).toHaveCount(0);
    await expect(page.getByTestId("visits-filter-employee")).toHaveCount(0);
  });

  // -------------------------------------------------------------------------
  // D25 — dashboard tile links match what the list pages read
  // -------------------------------------------------------------------------
  test("D25: dashboard tiles link with the exact params the target pages read", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, OFFICE);
    await page.goto("/");
    await expect(page.getByTestId("dashboard-office")).toBeVisible({ timeout: 15_000 });

    const tile = (name: RegExp) => page.getByRole("link", { name });
    await expect(tile(/Просрочени фактури/)).toHaveAttribute("href", /status=OVERDUE/);
    await expect(tile(/Сертификати ≤ 7 дни/)).toHaveAttribute("href", /expiringWithin=7/);
    await expect(tile(/Договори ≤ 7 дни/)).toHaveAttribute("href", /expiringWithin=7/);
    await expect(tile(/Графици храни/)).toHaveAttribute("href", /due=true/);

    // Certificates: filter input mirrors the param and the list request carries it.
    const certReq = page.waitForRequest(
      (r) =>
        r.url().includes("/api/client-employees?") &&
        r.url().includes("expiringWithin=7"),
    );
    await tile(/Сертификати ≤ 7 дни/).click();
    await certReq;
    await expect(page.getByPlaceholder("Изтичащи в дни")).toHaveValue("7");

    // Agreements.
    await page.goto("/");
    const agrReq = page.waitForRequest(
      (r) => r.url().includes("/api/agreements?") && r.url().includes("expiringWithin=7"),
    );
    await tile(/Договори ≤ 7 дни/).click();
    await agrReq;
    await expect(page.getByPlaceholder("Изтичащи в дни")).toHaveValue("7");

    // Overdue invoices → /payments filtered to OVERDUE.
    await page.goto("/");
    const payReq = page.waitForRequest(
      (r) =>
        r.url().includes("/api/invoices/outstanding?") &&
        r.url().includes("status=OVERDUE"),
    );
    await tile(/Просрочени фактури/).click();
    await payReq;
    await expect(page.getByTestId("payments-filter-status")).toContainText("Просрочена");

    // Food → only the due schedules.
    await page.goto("/");
    const foodReq = page.waitForRequest((r) =>
      r.url().includes("/api/food-schedules/due?"),
    );
    await tile(/Графици храни/).click();
    await foodReq;
    await expect(page.getByTestId("food-due-filter")).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // D27 — cash handover reversal (≤ 1 per handover, partial amount allowed)
  // -------------------------------------------------------------------------
  test("D27: «Реверсирай» a handover (partial amount + reason) → negative «Реверсия» row; only once", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, OFFICE);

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
    const handover = emp.days
      .flatMap((d) => d.entries ?? [])
      .find((x) => x.notes === TAG)!;
    expect(handover.kind ?? "HANDOVER").toBe("HANDOVER");
    expect(Number(handover.amount)).toBe(50);

    await page.goto("/cash");
    await page.getByTestId(`cash-employee-${emp.employeeId}`).click();
    const reverse = page.getByTestId(`cash-reverse-${handover.id}`);
    await expect(reverse).toBeVisible({ timeout: 15_000 });
    await expect(reverse).toHaveText("Реверсирай");
    await reverse.click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByTestId("reverse-amount")).toHaveValue("50.00"); // default = original
    // Amount above the original and a missing reason are rejected client-side.
    await dialog.getByTestId("reverse-amount").fill("60");
    await dialog.getByTestId("reverse-reason").fill("Грешна сума");
    await dialog.getByRole("button", { name: "Реверсирай" }).click();
    await expect(dialog.getByTestId("reverse-error")).toContainText("до 50,00");
    await dialog.getByTestId("reverse-amount").fill("20");
    await dialog.getByTestId("reverse-reason").fill("");
    await dialog.getByRole("button", { name: "Реверсирай" }).click();
    await expect(dialog.getByTestId("reverse-error")).toContainText("причина");

    // Partial reversal (20 of 50) with a reason.
    await dialog.getByTestId("reverse-reason").fill("Грешна сума");
    const done = page.waitForResponse(
      (r) => r.url().includes("/reverse") && r.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Реверсирай" }).click();
    expect((await done).status()).toBe(201);

    const reversalRow = page.locator('[data-testid^="cash-reversal-"]').first();
    await expect(reversalRow).toBeVisible({ timeout: 15_000 });
    await expect(reversalRow.getByTestId("cash-reversal-label")).toContainText(
      "Реверсия",
    );
    await expect(reversalRow.getByTestId("cash-reversal-label")).toContainText(
      "Грешна сума",
    );
    await expect(reversalRow).toContainText(/-\s?20,00|−\s?20,00/);
    // At most one reversal: the button is gone, and the API refuses a second one.
    await expect(page.getByTestId(`cash-reverse-${handover.id}`)).toHaveCount(0);
    const second = await page.request.post(`/api/cash-handovers/${handover.id}/reverse`, {
      data: { amount: "5.00", reason: "Втори опит" },
    });
    expect(second.status()).toBe(409);
    expect(((await second.json()) as { code: string }).code).toBe(
      "HANDOVER_ALREADY_REVERSED",
    );
  });

  // -------------------------------------------------------------------------
  // D28 — client first, sites filtered server-side
  // -------------------------------------------------------------------------
  for (const flow of [
    {
      name: "certificates",
      path: "/certificates",
      open: "Нов служител",
      client: "certificate-client",
      site: "certificate-site",
    },
    {
      name: "agreements",
      path: "/agreements",
      open: "Нов договор",
      client: "agreement-client",
      site: "agreement-site",
    },
  ] as const) {
    test(`D28: ${flow.name} drawer — client SearchSelect; sites are filtered by clientId on the server`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await login(page, OFFICE);
      const clientId = await t24ClientId(page);
      await page.goto(flow.path);
      await page.getByRole("button", { name: flow.open }).click();
      const drawer = page.getByRole("dialog");
      await expect(drawer).toBeVisible();

      // Site select is locked until a client is chosen.
      await expect(drawer.getByTestId(flow.site)).toBeDisabled();

      // Wait for the filtered sites response (not just the request) so the
      // Select has T24 rows before we open it.
      const sitesResp = page.waitForResponse(
        (r) =>
          r.url().includes("/api/sites?") &&
          r.url().includes(`clientId=${clientId}`) &&
          r.ok(),
      );
      const combo = drawer.getByTestId(flow.client).getByRole("combobox");
      await combo.click();
      await combo.fill("E2E T24");
      await page.getByRole("option", { name: new RegExp(T24_CLIENT) }).click();
      await sitesResp;

      // API guard: T24 must not carry generic seed sites («E2E Обект N»).
      const sitesBody = await getJson<{ items: Array<{ name: string }> }>(
        page,
        `/api/sites?page=1&pageSize=100&clientId=${clientId}`,
      );
      for (const site of sitesBody.items) {
        expect(site.name.startsWith("E2E T24")).toBe(true);
      }

      await expect(drawer.getByTestId(flow.site)).toBeEnabled();
      await drawer.getByTestId(flow.site).click();
      // Scope to the open Radix Select — page.getByRole("option") also matches
      // SearchSelect listbox rows and other filter Selects on the same page.
      const labels = (
        await page
          .locator("[data-radix-select-viewport]")
          .getByRole("option")
          .allInnerTexts()
      ).map((s) => s.trim());
      expect(labels).toEqual(expect.arrayContaining([T24_SITE_BATCH, T24_SITE_REPORT]));
      // Only this client's sites (plus the «—» placeholder on the certificate form).
      for (const label of labels) {
        expect(label === "—" || label.startsWith("E2E T24")).toBe(true);
      }
    });
  }

  // -------------------------------------------------------------------------
  // D30 — agreements / food badges
  // -------------------------------------------------------------------------
  test("D30: agreements show «Изтича» / «Подновен» / «Активен»; an overdue food schedule gets a warn badge", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, OFFICE);

    await page.goto("/agreements");
    // Client filter keeps all three T24 rows on one page (list is expiresAt-asc globally).
    const clientFilter = page.getByTestId("agreements-filter-client").getByRole("combobox");
    await clientFilter.click();
    await clientFilter.fill(T24_CLIENT);
    await page.getByRole("option", { name: new RegExp(T24_CLIENT) }).click();
    const rows = page.getByRole("row", { name: new RegExp(T24_CLIENT) });
    await expect(rows.first()).toBeVisible({ timeout: 15_000 });
    const statuses = await rows.getByTestId("agreement-status").allInnerTexts();
    expect(statuses).toEqual(expect.arrayContaining(["Изтича", "Подновен", "Активен"]));
    expect(statuses).not.toContain("Изтекъл");

    await page.goto("/food");
    const siteRows = page.getByRole("row", { name: new RegExp(T24_SITE_REPORT) });
    await expect(siteRows.first()).toBeVisible({ timeout: 15_000 });
    const badges = await siteRows.getByTestId("food-overdue-badge").allInnerTexts();
    // seed: one schedule −5d (overdue) and one +40d (not due) on the same site.
    expect(badges).toEqual(["Просрочен"]);
    await expect(siteRows).toHaveCount(2);
  });

  // -------------------------------------------------------------------------
  // D31 — aging: not-yet-due is its own bucket and buckets sum to the total
  // -------------------------------------------------------------------------
  test("D31: outstanding report labels every row with a bucket (incl. «Още не е дължима»); buckets sum to the total", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, OFFICE);

    type Outstanding = {
      totals: Record<string, string>;
      items: Array<{ invoiceId: string; number: string; agingBucket: string | null }>;
    };
    const report = await getJson<Outstanding>(
      page,
      "/api/reports/OUTSTANDING?pageSize=100",
    );
    const expected: Record<string, string> = {
      "0000009401": "not_due",
      "0000009402": "0_30",
      "0000009403": "31_60",
      "0000009404": "61_90",
      "0000009405": "90_plus",
    };
    for (const [number, bucket] of Object.entries(expected)) {
      expect(report.items.find((i) => i.number === number)?.agingBucket).toBe(bucket);
    }
    expect(report.items.every((i) => i.agingBucket !== null)).toBe(true);
    const cents = (v: string | undefined) => Math.round(Number(v ?? "0") * 100);
    const sum = ["not_due", "0_30", "31_60", "61_90", "90_plus"].reduce(
      (acc, k) => acc + cents(report.totals[k]),
      0,
    );
    expect(sum).toBe(cents(report.totals.outstanding));

    await page.goto("/reports/outstanding");
    await expect(page.getByRole("row", { name: /0000009401/ })).toContainText(
      "Още не е дължима",
      {
        timeout: 15_000,
      },
    );
    await expect(page.getByRole("row", { name: /0000009405/ })).toContainText("90+ дни");
    expect(await page.locator("body").innerText()).not.toMatch(
      /\b(not_due|90_plus|31_60)\b/,
    );
  });

  // -------------------------------------------------------------------------
  // D32 — export audit label (audit journal API exposes meta.label / meta.kindLabel)
  // -------------------------------------------------------------------------
  test("D32: a REVENUE export is audited as «Експорт на справка · Приходи» and is non-PII", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await login(page, ADMIN);
    const exp = await page.request.get(
      "/api/reports/REVENUE/export?format=excel&from=2020-01-01&to=2030-12-31",
    );
    expect(exp.status()).toBe(200);

    const audit = await getJson<{
      items: Array<{
        action: string;
        entityId: string | null;
        meta: Record<string, unknown> | null;
      }>;
    }>(page, "/api/audit-log?action=EXPORT&entityType=reports&page=1&pageSize=20");
    const row = audit.items.find((i) => i.entityId === "REVENUE");
    expect(row, "REVENUE export audit row").toBeTruthy();
    expect(row!.meta).toMatchObject({
      kind: "REVENUE",
      pii: false,
      label: "Експорт на справка",
      kindLabel: "Приходи",
    });
  });

  // -------------------------------------------------------------------------
  // Parking 2 — «Без имейли» on the notification sweep
  // -------------------------------------------------------------------------
  test("Parking 2: Settings → Известия has a «Без имейли» checkbox; the sweep is sent with noEmail=true and enqueues no e-mail", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page, ADMIN);
    await page.goto("/settings/notifications");
    const panel = page.getByTestId("notifications-sweep-panel");
    await expect(panel).toBeVisible({ timeout: 15_000 });
    await panel.getByRole("checkbox", { name: "Без имейли" }).click();

    const sweep = page.waitForResponse(
      (r) =>
        r.url().includes("/api/notifications/sweep") && r.request().method() === "POST",
    );
    await page.getByTestId("notifications-sweep-run").click();
    const res = await sweep;
    expect(res.url()).toContain("noEmail=true");
    expect(res.status()).toBeLessThan(300);
    const body = (await res.json()) as { emails: number };
    expect(body.emails).toBe(0);
    await expect(page.getByTestId("notifications-sweep-emails")).toContainText(
      "Изпратени имейли: 0",
    );
  });
});
