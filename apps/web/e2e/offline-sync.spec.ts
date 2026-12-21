import type { APIRequestContext, Browser, BrowserContext } from "@playwright/test";
import { expect, test, type Page } from "./fixtures.js";

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const FIELD = { email: "field@e2e.local", password: "E2eFieldPass1!" };

async function login(page: Page, creds: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(creds.email);
  await page.getByLabel("Парола", { exact: true }).fill(creds.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"));
}

/** A fresh valid 9-digit ЕИК (BULSTAT check digit) so every run gets its own client. */
function randomEik(): string {
  for (;;) {
    const digits = Array.from({ length: 8 }, () => Math.floor(Math.random() * 10));
    let sum = digits.reduce((acc, d, i) => acc + d * (i + 1), 0);
    let check = sum % 11;
    if (check === 10) {
      sum = digits.reduce((acc, d, i) => acc + d * (i + 3), 0);
      check = sum % 11;
      if (check === 10) check = 0;
    }
    const eik = `${digits.join("")}${check}`;
    if (!eik.startsWith("0")) return eik;
  }
}

function itemsOf<T>(body: unknown): T[] {
  return Array.isArray(body) ? (body as T[]) : ((body as { items: T[] }).items ?? []);
}

type Seed = {
  clientId: string;
  siteId: string;
  siteName: string;
  productId: string;
  productName: string;
  pointIds: string[];
};

/**
 * Admin-side fixtures: a new client + site in a FIELD area ("Център"), a product
 * and two monitoring points. Unique per run; FIELD may issue one invoice per
 * site and month, so every test needs its own site.
 */
async function seed(
  api: APIRequestContext,
  tag: string,
  options: { completeClient?: boolean } = {},
): Promise<Seed> {
  const suffix = `${tag}-${Date.now()}`;
  const areas = itemsOf<{ id: string; name: string }>(
    await (await api.get("/api/areas?page=1&pageSize=100")).json(),
  );
  const areaId = areas.find((a) => a.name === "Център")!.id;
  const siteTypes = itemsOf<{ id: string }>(
    await (await api.get("/api/site-types")).json(),
  );

  const client = await api.post("/api/clients", {
    data: {
      kind: "COMPANY",
      name: `E2E-T34 Клиент ${suffix}`,
      eik: randomEik(),
      registeredAddress: "гр. София, ул. Тест 34",
      ...(options.completeClient === false ? {} : { legalRepresentative: "Иван Тестов" }),
      email: "t34-offline@example.com",
    },
  });
  expect(client.status(), await client.text()).toBe(201);
  const clientId = ((await client.json()) as { id: string }).id;

  const siteName = `E2E-T34 Обект ${suffix}`;
  const site = await api.post("/api/sites", {
    data: {
      clientId,
      areaId,
      siteTypeId: siteTypes[0]!.id,
      name: siteName,
      address: "ул. Офлайн 1",
    },
  });
  expect(site.status(), await site.text()).toBe(201);
  const siteId = ((await site.json()) as { id: string }).id;

  // Leading "0" sorts first, so it is inside the 100-item picker page.
  const productName = `0 E2E-T34 Препарат ${suffix}`;
  const product = await api.post("/api/products", {
    data: { name: productName, formulation: "LIQUID", defaultUnit: "ML" },
  });
  expect(product.status(), await product.text()).toBe(201);
  const productId = ((await product.json()) as { id: string }).id;

  const pointIds: string[] = [];
  for (const [label, type] of [
    ["Т1", "NEOT"],
    ["Т2", "POT"],
  ] as const) {
    const point = await api.post(`/api/sites/${siteId}/monitoring-points`, {
      data: { label, type },
    });
    expect(point.status(), await point.text()).toBe(201);
    pointIds.push(((await point.json()) as { id: string }).id);
  }

  return { clientId, siteId, siteName, productId, productName, pointIds };
}

async function openSession(browser: Browser, creds: { email: string; password: string }) {
  const context = await browser.newContext({
    baseURL: "http://127.0.0.1:5173",
    locale: "bg-BG",
  });
  const page = await context.newPage();
  await login(page, creds);
  return { context, page };
}

/** Opens the visit form online so the pickers (products, points) are cached, then drops the network. */
async function openVisitFormThenGoOffline(
  page: Page,
  context: BrowserContext,
  seeded: Seed,
) {
  const productsLoaded = page.waitForResponse(
    (r) => r.url().includes("/api/products?") && r.status() === 200,
  );
  const pointsLoaded = page.waitForResponse(
    (r) =>
      r.url().includes(`/api/sites/${seeded.siteId}/monitoring-points`) &&
      r.status() === 200,
  );
  await page.goto(`/visits/new?siteId=${seeded.siteId}`);
  await expect(page.getByTestId("visit-form")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("visit-site-name")).toHaveValue(seeded.siteName, {
    timeout: 15_000,
  });
  await Promise.all([productsLoaded, pointsLoaded]);

  await context.setOffline(true);
  await expect(page.getByTestId("sync-offline")).toBeVisible();
}

async function recordVisitOffline(page: Page) {
  await page.getByTestId("visit-treatment-type").click();
  await page.getByRole("option", { name: "Друго" }).click();
  await page.getByTestId("visit-amount").fill("100");
  await page.getByRole("button", { name: "Запази" }).click();
  await expect(page.getByTestId("pending-visit")).toBeVisible({ timeout: 10_000 });
  expect(new URL(page.url()).searchParams.get("pending")).toBeTruthy();
}

test.describe("Task 34 offline mode", () => {
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name !== "phone-390",
      "intentional: field work is the phone path; one-shot data per run",
    );
  });

  test.describe("full offline visit", () => {
    test.use({
      consoleGuard: {
        // Background polls (notifications, session) fail while the network is off.
        allowConsole: [/Failed to fetch/, /ERR_INTERNET_DISCONNECTED/, /NetworkError/],
      },
    });

    test("FIELD records visit + product + check + draft invoice + cash offline; all sync with a real number", async ({
      page,
      browser,
    }) => {
      test.setTimeout(180_000);
      const admin = await openSession(browser, ADMIN);
      try {
        const seeded = await seed(admin.page.request, "full");
        await login(page, FIELD);
        await openVisitFormThenGoOffline(page, page.context(), seeded);
        await recordVisitOffline(page);

        // Product
        await page.getByTestId("offline-product-picker").click();
        await page.getByRole("option", { name: seeded.productName }).click();
        await page.getByTestId("offline-product-quantity").fill("2.5");
        await page.getByTestId("offline-product-add").click();
        await expect(page.getByTestId("pending-products")).toContainText(
          seeded.productName,
        );

        // NEOT/POT checks
        await page.getByTestId(`offline-check-${seeded.pointIds[1]}`).click();
        await page.getByRole("option", { name: "Активност" }).click();
        await page.getByTestId("offline-checks-save").click();

        // Draft invoice: provisional number, print blocked
        await page.getByTestId("offline-invoice-create").click();
        const number = page.getByTestId("provisional-invoice-number");
        await expect(number).toHaveText(/^DRAFT-[0-9a-f-]{36}$/);
        await expect(page.getByTestId("provisional-invoice-pdf")).toBeDisabled();

        // Cash payment
        await page.getByTestId("offline-cash-amount").fill("50");
        await page.getByTestId("offline-cash-add").click();
        await expect(page.getByTestId("pending-cash")).toBeVisible();

        await expect(page.getByTestId("sync-pending-count")).toHaveText(
          "5 чакащи синхронизация",
        );

        // Nothing reached the server yet.
        const before = await admin.page.request.get(
          `/api/visits?siteId=${seeded.siteId}&page=1&pageSize=5`,
        );
        expect(((await before.json()) as { total: number }).total).toBe(0);

        // Back online → automatic sync (no button press).
        await page.context().setOffline(false);
        await expect(page.getByTestId("pending-visit-synced")).toBeVisible({
          timeout: 30_000,
        });
        await expect(number).toHaveText(/^\d{10}$/, { timeout: 30_000 });
        await expect(page.getByTestId("provisional-invoice-pdf")).toBeEnabled();
        await expect(page.getByTestId("sync-badge")).toHaveCount(0, { timeout: 15_000 });
        const realNumber = (await number.textContent())!.trim();

        // Server state: one visit with product, both checks, the invoice and the cash payment.
        const visits = (await (
          await admin.page.request.get(
            `/api/visits?siteId=${seeded.siteId}&page=1&pageSize=5`,
          )
        ).json()) as { total: number; items: Array<{ id: string }> };
        expect(visits.total).toBe(1);
        const visitId = visits.items[0]!.id;
        const visit = (await (
          await admin.page.request.get(`/api/visits/${visitId}`)
        ).json()) as {
          invoice: { id: string; number: string } | null;
        };
        expect(visit.invoice?.number).toBe(realNumber);

        const products = itemsOf<{ productId: string; quantity: string }>(
          await (await admin.page.request.get(`/api/visits/${visitId}/products`)).json(),
        );
        expect(products).toHaveLength(1);
        expect(products[0]!.productId).toBe(seeded.productId);
        expect(Number(products[0]!.quantity)).toBe(2.5);

        const checks = itemsOf<{ pointId: string; status: string }>(
          await (
            await admin.page.request.get(`/api/visits/${visitId}/point-checks`)
          ).json(),
        );
        expect(checks.map((c) => c.status).sort()).toEqual(["ACTIVITY", "OK"]);

        const payments = itemsOf<{ amount: string }>(
          await (
            await admin.page.request.get(`/api/invoices/${visit.invoice!.id}/payments`)
          ).json(),
        );
        expect(payments.map((p) => p.amount)).toEqual(["50.00"]);

        // Printing works once the number is real.
        const pdf = await admin.page.request.get(
          `/api/invoices/${visit.invoice!.id}/pdf?copy=0`,
        );
        expect(pdf.status()).toBe(200);
      } finally {
        await admin.context.close();
      }
    });
  });

  test.describe("draft on a server visit", () => {
    test.use({
      consoleGuard: {
        allowConsole: [/Failed to fetch/, /ERR_INTERNET_DISCONNECTED/, /NetworkError/],
      },
    });

    test("ADMIN: e-mail and print stay blocked while the invoice is DRAFT", async ({
      page,
      browser,
    }) => {
      test.setTimeout(150_000);
      const field = await openSession(browser, FIELD);
      try {
        await login(page, ADMIN);
        const seeded = await seed(page.request, "email");
        const created = await field.page.request.post("/api/visits", {
          data: {
            siteId: seeded.siteId,
            visitDate: new Date().toLocaleDateString("sv-SE", {
              timeZone: "Europe/Sofia",
            }),
            treatmentType: "OTHER",
            chargedAmount: 80,
            clientMutationId: crypto.randomUUID(),
          },
        });
        expect(created.status(), await created.text()).toBe(201);
        const visitId = ((await created.json()) as { id: string }).id;

        await page.goto(`/visits/${visitId}/edit`);
        await expect(page.getByTestId("visit-issue-invoice")).toBeVisible({
          timeout: 15_000,
        });

        await page.context().setOffline(true);
        await page.getByTestId("visit-issue-invoice").click();
        await page.getByRole("button", { name: "Издай" }).click();

        const draft = page.getByTestId("visit-invoice-draft");
        await expect(draft).toBeVisible();
        await expect(draft.getByTestId("provisional-invoice-number")).toHaveText(
          /^DRAFT-/,
        );
        await expect(draft.getByTestId("provisional-invoice-email")).toBeDisabled();
        await expect(draft.getByTestId("provisional-invoice-pdf")).toBeDisabled();
        await expect(draft).toContainText("след синхронизация");

        await page.context().setOffline(false);
        // Synced: the page switches to the regular issued-invoice view with the real number.
        const issued = page.getByTestId("visit-invoice-issued");
        await expect(issued).toBeVisible({ timeout: 30_000 });
        await expect(issued).toContainText(/\d{10}/);
        await expect(issued.getByTestId("visit-invoice-pdf")).toBeEnabled();
        await expect(draft).toHaveCount(0);
      } finally {
        await field.context.close();
      }
    });
  });

  test.describe("failed sync", () => {
    test.use({
      consoleGuard: {
        allowConsole: [/Failed to fetch/, /ERR_INTERNET_DISCONNECTED/, /NetworkError/],
        // The draft invoice is rejected once: the client lacks a legal representative.
        allowApiFailures: [{ status: 422, url: /\/issue-invoice/ }],
      },
    });

    test("a rejected item shows the server error and succeeds on retry", async ({
      page,
      browser,
    }) => {
      test.setTimeout(180_000);
      const admin = await openSession(browser, ADMIN);
      try {
        const seeded = await seed(admin.page.request, "retry", { completeClient: false });
        await login(page, FIELD);
        await openVisitFormThenGoOffline(page, page.context(), seeded);
        await recordVisitOffline(page);
        await page.getByTestId("offline-invoice-create").click();
        await expect(page.getByTestId("sync-pending-count")).toHaveText(
          "2 чакащи синхронизация",
        );

        await page.context().setOffline(false);
        await expect(page.getByTestId("pending-visit-synced")).toBeVisible({
          timeout: 30_000,
        });

        await page.getByTestId("sync-badge").click();
        const queue = page.getByTestId("sync-queue");
        const failed = queue.locator('[data-testid^="sync-item-"]').filter({
          has: page.getByTestId("sync-item-error"),
        });
        await expect(failed).toHaveCount(1, { timeout: 15_000 });
        await expect(failed.getByTestId("sync-item-error")).toContainText(
          "Липсват данни на клиента",
        );
        await expect(failed.getByTestId("sync-item-status")).toHaveText("Грешка");

        // Office fixes the client, the field user retries the same item.
        const fix = await admin.page.request.patch(`/api/clients/${seeded.clientId}`, {
          data: { legalRepresentative: "Иван Тестов" },
        });
        expect(fix.status(), await fix.text()).toBe(200);

        await failed.getByTestId("sync-item-retry").click();
        await expect(queue.getByTestId("sync-item-error")).toHaveCount(0, {
          timeout: 30_000,
        });
        await expect(
          queue.getByTestId("sync-item-status").filter({ hasText: "Грешка" }),
        ).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("sync-badge")).toHaveCount(0, { timeout: 15_000 });
        await expect(page.getByTestId("provisional-invoice-number")).toHaveText(
          /^\d{10}$/,
        );
      } finally {
        await admin.context.close();
      }
    });
  });
});
