import { expect, test, type Page } from "./fixtures.js";

const OFFICE = { email: "office@e2e.local", password: "E2eOfficePass1!" };
const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };

async function login(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(email);
  await page.getByLabel("Парола", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test.describe("invoices", () => {
  test.describe("OFFICE create + issue", () => {
    test.use({
      consoleGuard: {
        allowApiFailures: [{ status: 409, url: /\/api\/invoices/ }],
      },
    });

    test("desktop: draft with 2 visits, totals, issue, readonly, PATCH 409", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name === "phone-390",
        "intentional: full OFFICE invoice flow on desktop; phone has condensed case",
      );
      test.setTimeout(180_000);

      const suffix = `T15-${Date.now()}`;

      await login(page, OFFICE.email, OFFICE.password);
      await page.goto("/invoices");
      await expect(page.getByRole("heading", { level: 1, name: "Фактури" })).toBeVisible({
        timeout: 15_000,
      });
      await page.getByRole("link", { name: "Нова фактура" }).click();
      await expect(page.getByTestId("invoice-form")).toBeVisible({ timeout: 10_000 });

      // Prefer a client with complete issue data (D9). Avoid «Непълен» / notify stubs.
      const clientInput = page.getByRole("combobox", { name: /Търсене на клиент/ });
      await clientInput.click();
      await clientInput.fill("E2E T23 Клиент");
      const firstOption = page.locator('[role="option"] button').first();
      await expect(firstOption).toBeVisible({ timeout: 10_000 });
      const clientName = ((await firstOption.textContent()) ?? "").trim();
      await firstOption.click();
      expect(clientName.length).toBeGreaterThan(0);

      // Wait for visits checklist (may be empty if client has none — then add manual lines).
      await expect(page.getByTestId("invoice-visits")).toBeVisible({ timeout: 10_000 });
      const visitBoxes = page.getByTestId("invoice-visits").locator('button[role="checkbox"]');
      const visitCount = await visitBoxes.count();
      if (visitCount >= 2) {
        await visitBoxes.nth(0).click();
        await visitBoxes.nth(1).click();
        await expect(page.getByTestId("invoice-line-description")).toHaveCount(2);
      } else {
        await page.getByRole("button", { name: "Добави ред" }).click();
        await page.getByTestId("invoice-line-description").fill(`Услуга ${suffix} A`);
        await page.getByTestId("invoice-line-unit-price").fill("100");
        await page.getByRole("button", { name: "Добави ред" }).click();
        await page.getByTestId("invoice-line-description").nth(1).fill(`Услуга ${suffix} B`);
        await page.getByTestId("invoice-line-unit-price").nth(1).fill("50");
      }

      await expect(page.getByTestId("invoice-totals")).toBeVisible();
      const totalsText = await page.getByTestId("invoice-totals").textContent();
      expect(totalsText).toMatch(/\d/);

      const createResp = page.waitForResponse(
        (r) =>
          r.url().includes("/api/invoices") &&
          r.request().method() === "POST" &&
          (r.status() === 200 || r.status() === 201),
      );
      await page.getByTestId("invoice-save").click();
      const created = await createResp;
      const invoiceId = ((await created.json()) as { id: string }).id;

      await expect(page).toHaveURL(new RegExp(`/invoices/${invoiceId}`));
      await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 10_000 });

      await page.getByTestId("invoice-issue-open").click();
      await expect(
        page.getByText(
          "След издаване фактурата не може да се променя. Номерът ще бъде зададен при издаването.",
        ),
      ).toBeVisible();
      const issueResp = page.waitForResponse(
        (r) =>
          r.url().includes(`/api/invoices/${invoiceId}/issue`) &&
          r.request().method() === "POST" &&
          r.status() === 200,
      );
      await page.getByRole("button", { name: "Издай" }).click();
      const issued = await issueResp;
      const number = ((await issued.json()) as { number: string }).number;
      expect(number).toMatch(/^\d{10}$/);

      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId("invoice-issued").locator(".font-mono").first()).toHaveText(
        number,
      );
      await expect(page.getByTestId("invoice-form")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Запази като чернова" })).toHaveCount(0);

      // Reopen issued → still read-only.
      await page.goto(`/invoices/${invoiceId}`);
      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId("invoice-form")).toHaveCount(0);

      // PATCH issued → 409 (immutable / already issued).
      const patchStatus = await page.evaluate(async (id) => {
        const res = await fetch(`/api/invoices/${id}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ notes: "hack" }),
        });
        return res.status;
      }, invoiceId);
      expect([409, 422]).toContain(patchStatus);
    });

    test("phone: condensed create + issue + readonly", async ({ page }, testInfo) => {
      test.skip(
        testInfo.project.name !== "phone-390",
        "intentional: condensed phone invoice path",
      );
      test.setTimeout(180_000);
      const suffix = `T15p-${Date.now()}`;

      await login(page, OFFICE.email, OFFICE.password);
      await page.goto("/invoices/new");
      await expect(page.getByTestId("invoice-form")).toBeVisible({ timeout: 10_000 });

      const clientInput = page.getByRole("combobox", { name: /Търсене на клиент/ });
      await clientInput.click();
      await clientInput.fill("a");
      const firstOption = page.locator('[role="option"] button').first();
      await expect(firstOption).toBeVisible({ timeout: 10_000 });
      await firstOption.click();

      await page.getByRole("button", { name: "Добави ред" }).click();
      await page.getByTestId("invoice-line-description").fill(`Телефон ${suffix}`);
      await page.getByTestId("invoice-line-unit-price").fill("40");

      const createResp = page.waitForResponse(
        (r) =>
          r.url().includes("/api/invoices") &&
          r.request().method() === "POST" &&
          (r.status() === 200 || r.status() === 201),
      );
      await page.getByTestId("invoice-save").click();
      const created = await createResp;
      const invoiceId = ((await created.json()) as { id: string }).id;

      await page.getByTestId("invoice-issue-open").click();
      await page.getByRole("button", { name: "Издай" }).click();
      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("invoice-form")).toHaveCount(0);

      await page.goto(`/invoices/${invoiceId}`);
      await expect(page.getByTestId("invoice-issued")).toBeVisible();
    });
  });

  test.describe("ADMIN issued lock override", () => {
    test.use({
      consoleGuard: {
        allowApiFailures: [
          { status: 409, url: /\/api\/invoices/ },
          { status: 403, url: /\/api\/invoices/ },
        ],
      },
    });

    test("admin can edit and cancel an issued invoice; office cannot", async ({
      page,
    }, testInfo) => {
      test.skip(
        testInfo.project.name === "phone-390",
        "intentional: role lock is covered on desktop",
      );
      test.setTimeout(120_000);

      await login(page, ADMIN.email, ADMIN.password);
      const clients = await page.request.get("/api/clients?page=1&pageSize=5&search=E2E T23");
      expect(clients.ok()).toBeTruthy();
      const clientId = ((await clients.json()) as { items: Array<{ id: string }> }).items[0]?.id;
      expect(clientId).toBeTruthy();

      const draft = await page.request.post("/api/invoices", {
        data: {
          clientId,
          lines: [
            {
              description: "Заключена услуга",
              quantity: "1.000",
              unitPrice: "50.00",
              vatRate: "20.00",
            },
          ],
        },
      });
      expect(draft.ok()).toBeTruthy();
      const invoiceId = ((await draft.json()) as { id: string }).id;
      const issued = await page.request.post(`/api/invoices/${invoiceId}/issue`, { data: {} });
      expect(issued.ok()).toBeTruthy();
      const number = ((await issued.json()) as { number: string }).number;

      await page.goto(`/invoices/${invoiceId}`);
      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("invoice-edit-open")).toBeVisible();
      await page.getByTestId("invoice-edit-open").click();
      await expect(page.getByTestId("invoice-form")).toBeVisible();
      await page.getByTestId("invoice-line-description").fill("Поправена услуга");
      const saveResp = page.waitForResponse(
        (r) =>
          r.url().includes(`/api/invoices/${invoiceId}`) &&
          r.request().method() === "PATCH" &&
          r.status() === 200,
      );
      await page.getByTestId("invoice-save").click();
      const saved = await saveResp;
      expect(((await saved.json()) as { number: string }).number).toBe(number);
      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Поправена услуга")).toBeVisible();

      await page.getByTestId("invoice-menu-more").click();
      await expect(page.getByTestId("invoice-cancel-open")).toBeVisible();
      await page.keyboard.press("Escape");

      await page.locator('header button[aria-haspopup="menu"]').click();
      await page.getByRole("menuitem", { name: "Изход" }).click();
      await expect(page).toHaveURL(/\/login/);

      await login(page, OFFICE.email, OFFICE.password);
      await page.goto(`/invoices/${invoiceId}`);
      await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("invoice-edit-open")).toHaveCount(0);
      await expect(page.getByTestId("invoice-form")).toHaveCount(0);
      await page.getByTestId("invoice-menu-more").click();
      await expect(page.getByTestId("invoice-cancel-open")).toHaveCount(0);

      const patchStatus = await page.evaluate(async (id) => {
        const res = await fetch(`/api/invoices/${id}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ notes: "office hack" }),
        });
        return res.status;
      }, invoiceId);
      expect(patchStatus).toBe(409);

      const cancelStatus = await page.evaluate(async (id) => {
        const res = await fetch(`/api/invoices/${id}/cancel`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ reason: "Опит от офис" }),
        });
        return res.status;
      }, invoiceId);
      expect(cancelStatus).toBe(403);
    });
  });

  test.describe("FIELD forbidden", () => {
    test("nav hidden and /invoices redirects home", async ({ page }) => {
      await login(page, FIELD.email, FIELD.password);
      await page.goto("/sites");
      await expect(page.getByRole("heading", { level: 1, name: "Обекти" })).toBeVisible({
        timeout: 15_000,
      });

      const nav = page.getByRole("navigation", { name: "Основна навигация" });
      // Desktop nav may be hidden on phone — check menu or side nav when visible.
      if (await nav.isVisible()) {
        await expect(nav.getByRole("link", { name: "Фактури" })).toHaveCount(0);
      } else {
        await page.getByRole("button", { name: "Отвори менюто" }).click();
        const drawer = page.getByRole("dialog");
        await expect(drawer.getByRole("link", { name: "Фактури" })).toHaveCount(0);
        await page.keyboard.press("Escape");
      }

      await page.goto("/invoices");
      await expect(page).not.toHaveURL(/\/invoices/);
      await expect(page).toHaveURL(/\/$/);
    });
  });
});
