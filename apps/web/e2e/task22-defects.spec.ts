import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 22 defect reproduction (D1 credit notes, D2 batch VAT split,
 * D5 company profile, D6 0% VAT basis). Uses the fixtures from
 * apps/api/scripts/seed-e2e-users.ts (tag __e2e_task22_v1__):
 *   9100 partial credit 30% · 9102 partial credit 50% · 9104 fully credited
 *   9106 0% VAT with basis · draft 0% without basis.
 * Mutating flows create their own documents and restore the company profile.
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const ZERO_BASIS_FRAGMENT = "ал. 9 ЗДДС";

const PARTIAL_TITLE = "Издаване на частично кредитно известие?";
const PARTIAL_DESCRIPTION =
  "Остатъкът по фактурата ще намалее с посочената сума. Оригиналната фактура остава издадена.";
const FULL_TITLE = "Издаване на кредитно известие?";
const FULL_DESCRIPTION =
  "Оригиналната фактура ще бъде маркирана като анулирана с кредитно известие. Номерът се задава при издаване.";

type InvoiceListItem = {
  id: string;
  number: string | null;
  status: string;
  lines?: Array<{ description: string }>;
};

type ProfileBody = {
  legalName: string;
  eik: string;
  vatNumber: string | null;
  registeredAddress: string;
  mol: string;
  iban: string;
  bankName: string;
};

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

async function findByNumber(page: Page, number: string): Promise<InvoiceListItem> {
  for (let pageNo = 1; pageNo <= 40; pageNo++) {
    const res = await page.request.get(`/api/invoices?page=${pageNo}&pageSize=50`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: InvoiceListItem[]; total: number };
    const hit = body.items.find((i) => i.number === number);
    if (hit) return hit;
    if (pageNo * 50 >= body.total) break;
  }
  throw new Error(`Invoice ${number} not found — run seed-e2e-users.ts`);
}

async function findSeededDraft(page: Page): Promise<InvoiceListItem> {
  for (let pageNo = 1; pageNo <= 40; pageNo++) {
    const res = await page.request.get(`/api/invoices?page=${pageNo}&pageSize=50&status=DRAFT`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: InvoiceListItem[]; total: number };
    for (const item of body.items) {
      const detail = await page.request.get(`/api/invoices/${item.id}`);
      const json = (await detail.json()) as { lines: Array<{ description: string }> };
      if (json.lines.some((l) => l.description === "E2E чернова 0% ДДС без основание")) {
        return item;
      }
    }
    if (pageNo * 50 >= body.total) break;
  }
  throw new Error("Seeded 0% draft not found — run seed-e2e-users.ts");
}

async function pdfText(bytes: Buffer): Promise<string> {
  // unpdf lives in apps/api; resolve it from there (no new web dependency).
  const apiRequire = createRequire(path.resolve(process.cwd(), "../api/package.json"));
  const unpdf = (await import(pathToFileURL(apiRequire.resolve("unpdf")).href)) as {
    extractText: (doc: unknown, opts: { mergePages: true }) => Promise<{ text: string | string[] }>;
    getDocumentProxy: (data: Uint8Array) => Promise<unknown>;
  };
  const doc = await unpdf.getDocumentProxy(new Uint8Array(bytes));
  const { text } = await unpdf.extractText(doc, { mergePages: true });
  return (Array.isArray(text) ? text.join(" ") : text).replace(/\s+/g, " ");
}

test.describe("Task 22 defects", () => {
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
        { status: 409, url: /\/api\/invoices/ },
        { status: 422, url: /\/api\/invoices/ },
      ],
    },
  });

  test("D1: partial credit keeps invoice ISSUED with reduced outstanding; full credit cancels; dialog copy differs", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);

    // 9100: 120.00 gross, credit 36.00 (30%) → outstanding 84.00, still ISSUED.
    const partial30 = await findByNumber(page, "0000009100");
    const api30 = await page.request.get(`/api/invoices/${partial30.id}`);
    const d30 = (await api30.json()) as {
      status: string;
      outstanding: string;
      creditNotes: Array<{ grossAmount: string }>;
    };
    expect(d30.status).toBe("ISSUED");
    expect(d30.outstanding).toBe("84.00");
    expect(d30.creditNotes.map((c) => c.grossAmount)).toEqual(["36.00"]);

    await page.goto(`/invoices/${partial30.id}`);
    await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("invoice-cancelled-banner")).toHaveCount(0);
    await expect(page.getByTestId("invoice-outstanding-line")).toContainText("84,00");
    await expect(page.getByTestId("invoice-credit-notes")).toContainText("36,00");

    // 9102: 50% credit (60.00) → outstanding 60.00, ISSUED.
    const partial50 = await findByNumber(page, "0000009102");
    const d50 = (await (await page.request.get(`/api/invoices/${partial50.id}`)).json()) as {
      status: string;
      outstanding: string;
    };
    expect(d50.status).toBe("ISSUED");
    expect(d50.outstanding).toBe("60.00");

    // 9104: full credit → CANCELLED_BY_CREDIT_NOTE; outstanding 0; payments rejected.
    const full = await findByNumber(page, "0000009104");
    const dFull = (await (await page.request.get(`/api/invoices/${full.id}`)).json()) as {
      status: string;
    };
    expect(dFull.status).toBe("CANCELLED_BY_CREDIT_NOTE");
    await page.goto(`/invoices/${full.id}`);
    await expect(page.getByTestId("invoice-cancelled-banner")).toBeVisible({ timeout: 15_000 });
    const payment = await page.request.post(`/api/invoices/${full.id}/payments`, {
      data: { amount: "1.00", method: "BANK_TRANSFER", paidAt: new Date().toISOString().slice(0, 10) },
    });
    expect(payment.status()).toBe(409);

    // Cumulative cap: 9102 (gross 120, 60 credited) + 100.00 net (120 gross) → 409.
    const over = await page.request.post(`/api/invoices/${partial50.id}/credit-note`, {
      data: {
        referencesInvoiceId: partial50.id,
        reason: "над лимита",
        lines: [{ description: "x", quantity: "1", unitPrice: "100.00", vatRate: "20" }],
      },
    });
    expect(over.status()).toBe(409);
    expect(((await over.json()) as { code: string }).code).toBe("CREDIT_NOTE_EXCEEDS_ORIGINAL");

    // Dialog copy (never confirmed): partial amount vs full amount on 9102.
    await page.goto(`/invoices/${partial50.id}/credit-note`);
    await expect(page.getByTestId("credit-note-form")).toBeVisible({ timeout: 15_000 });
    await page.getByTestId("credit-note-reason").fill("E2E частично");
    const priceInput = page.getByRole("textbox").nth(2);
    const originalPrice = await priceInput.inputValue();
    await priceInput.fill("10.00");
    await page.getByTestId("credit-note-issue").click();
    const partialDialog = page.getByRole("alertdialog");
    await expect(partialDialog).toContainText(PARTIAL_TITLE);
    await expect(partialDialog).toContainText(PARTIAL_DESCRIPTION);
    await expect(partialDialog).not.toContainText("маркирана като анулирана");
    await page.keyboard.press("Escape");

    await priceInput.fill(originalPrice);
    await page.getByTestId("credit-note-issue").click();
    const fullDialog = page.getByRole("alertdialog");
    await expect(fullDialog).toContainText(FULL_TITLE);
    await expect(fullDialog).toContainText(FULL_DESCRIPTION);
    await page.keyboard.press("Escape");
  });

  test("D2: batch splits a VAT-inclusive subscription rate (90.00 → 75.00 + 15.00)", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await login(page);
    const suffix = String(Date.now());

    const areaRes = await page.request.post("/api/areas", {
      data: { name: `E2E-T22 Район ${suffix}` },
    });
    expect(areaRes.status()).toBe(201);
    const areaId = ((await areaRes.json()) as { id: string }).id;

    try {
      const types = (await (await page.request.get("/api/site-types")).json()) as {
        items?: Array<{ id: string }>;
      } & Array<{ id: string }>;
      const siteTypeId = (types.items ?? types)[0]!.id;
      const clients = (await (await page.request.get("/api/clients?page=1&pageSize=1")).json()) as {
        items: Array<{ id: string }>;
      };
      const clientId = clients.items[0]!.id;

      const siteRes = await page.request.post("/api/sites", {
        data: {
          clientId,
          areaId,
          siteTypeId,
          name: `E2E-T22 Обект ${suffix}`,
          address: "ул. Тест 1",
        },
      });
      expect(siteRes.status()).toBe(201);
      const siteId = ((await siteRes.json()) as { id: string }).id;

      const subRes = await page.request.post("/api/subscriptions", {
        data: {
          siteId,
          services: ["INSECT_CONTROL"],
          frequency: "MONTHLY",
          rate: 90,
          rateIncludesVat: true,
          startDate: "2026-01-01",
        },
      });
      expect(subRes.status()).toBe(201);

      // Unique far-future month so reruns never collide on (site, billing_month).
      const month = `203${(Number(suffix) % 9) + 1}-${String((Number(suffix) % 12) + 1).padStart(2, "0")}`;
      const batch = await page.request.post("/api/invoices/batch", {
        data: { month, areaId, dryRun: false },
      });
      expect(batch.status()).toBe(201);
      const created = ((await batch.json()) as { createdIds: string[] }).createdIds;
      expect(created).toHaveLength(1);

      const draft = (await (await page.request.get(`/api/invoices/${created[0]}`)).json()) as {
        status: string;
        grossAmount: string;
        lines: Array<{ unitPrice: string; vatAmount: string; lineTotal: string }>;
      };
      expect(draft.status).toBe("DRAFT");
      expect(draft.lines[0]).toMatchObject({
        unitPrice: "75.00",
        vatAmount: "15.00",
        lineTotal: "75.00",
      });
      expect(draft.grossAmount).toBe("90.00");

      await page.goto(`/invoices/${created[0]}`);
      await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("invoice-totals")).toContainText("90,00");
    } finally {
      await page.request.patch(`/api/areas/${areaId}`, { data: { isActive: false } });
    }
  });

  test("D5: placeholder profile blocks issue; UI form fixes it; PDF shows the new supplier only", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await login(page);

    const before = (await (await page.request.get("/api/company-profile")).json()) as ProfileBody;
    const restore: ProfileBody = {
      legalName: before.legalName,
      eik: before.eik,
      vatNumber: before.vatNumber,
      registeredAddress: before.registeredAddress,
      mol: before.mol,
      iban: before.iban,
      bankName: before.bankName,
    };

    try {
      // Back to the migration placeholder.
      const reset = await page.request.patch("/api/company-profile", {
        data: {
          legalName: "Настройте фирмените данни",
          eik: "000000000",
          vatNumber: null,
          registeredAddress: "Настройте адреса в Настройки → Фирма",
          mol: "Настройте представителя",
          iban: "Настройте IBAN",
          bankName: "Настройте банката",
        },
      });
      expect(reset.status()).toBe(200);

      const clients = (await (await page.request.get("/api/clients?page=1&pageSize=1")).json()) as {
        items: Array<{ id: string }>;
      };
      const create = await page.request.post("/api/invoices", {
        data: {
          clientId: clients.items[0]!.id,
          lines: [{ description: "E2E D5", quantity: "1", unitPrice: "10.00", vatRate: "20" }],
        },
      });
      expect(create.status()).toBe(201);
      const draftId = ((await create.json()) as { id: string }).id;

      const blocked = await page.request.post(`/api/invoices/${draftId}/issue`, { data: {} });
      expect(blocked.status()).toBe(422);
      expect(((await blocked.json()) as { code: string }).code).toBe("COMPANY_PROFILE_NOT_SET");

      // UI: banner visible, form blank, fill and save.
      await page.goto("/settings/company");
      await expect(page.getByTestId("company-placeholder-banner")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("company-legal-name")).toHaveValue("");
      await page.getByTestId("company-legal-name").fill("Е2Е Тест Фирма ЕООД");
      await page.getByTestId("company-eik").fill("175374414");
      await page.getByTestId("company-vat-number").fill("BG175374414");
      await page.getByTestId("company-address").fill("гр. Варна, ул. Тестова 7");
      await page.getByTestId("company-mol").fill("Тест Тестов");
      await page.getByTestId("company-iban").fill("BG80BNBG96611020345678");
      await page.getByTestId("company-bank").fill("Тест Банка АД");
      const saved = page.waitForResponse(
        (r) => r.url().includes("/api/company-profile") && r.request().method() === "PATCH",
      );
      await page.getByTestId("company-save").click();
      expect((await saved).status()).toBe(200);
      await page.reload();
      await expect(page.getByTestId("company-placeholder-banner")).toHaveCount(0);
      await expect(page.getByTestId("company-legal-name")).toHaveValue("Е2Е Тест Фирма ЕООД");

      const issued = await page.request.post(`/api/invoices/${draftId}/issue`, { data: {} });
      expect(issued.status()).toBe(200);

      const pdf = await page.request.get(`/api/invoices/${draftId}/pdf?copy=0`);
      expect(pdf.status()).toBe(200);
      const text = await pdfText(await pdf.body());
      expect(text).toContain("Е2Е Тест Фирма ЕООД");
      expect(text).toContain("175374414");
      expect(text).toContain("BG80BNBG96611020345678");
      for (const bad of ["Примерна", "BG00XXXX", "BG000000000", "ДД Пест Контрол"]) {
        expect(text).not.toContain(bad);
      }
    } finally {
      const back = await page.request.patch("/api/company-profile", { data: restore });
      expect(back.status()).toBe(200);
    }
  });

  test("D6: 0% line without vat_basis cannot be issued; with basis it issues and the PDF prints it", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await login(page);

    // Seeded draft stays untouched: issue is rejected, nothing changes.
    const seeded = await findSeededDraft(page);
    const rejectedSeed = await page.request.post(`/api/invoices/${seeded.id}/issue`, { data: {} });
    expect(rejectedSeed.status()).toBe(409);
    expect(((await rejectedSeed.json()) as { code: string }).code).toBe("VAT_BASIS_REQUIRED");

    // Seeded issued 0% invoice already prints its basis.
    const issued9106 = await findByNumber(page, "0000009106");
    const seedPdf = await page.request.get(`/api/invoices/${issued9106.id}/pdf?copy=0`);
    expect(seedPdf.status()).toBe(200);
    expect(await pdfText(await seedPdf.body())).toContain(ZERO_BASIS_FRAGMENT);

    // Own draft, fixed through the UI.
    const clients = (await (await page.request.get("/api/clients?page=1&pageSize=1")).json()) as {
      items: Array<{ id: string }>;
    };
    const create = await page.request.post("/api/invoices", {
      data: {
        clientId: clients.items[0]!.id,
        lines: [{ description: "E2E D6 износ", quantity: "1", unitPrice: "25.00", vatRate: "0" }],
      },
    });
    expect(create.status()).toBe(201);
    const draftId = ((await create.json()) as { id: string }).id;

    await page.goto(`/invoices/${draftId}`);
    await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("invoice-line-vat-basis")).toBeVisible();

    await page.getByTestId("invoice-issue-open").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Издай" }).click();
    await expect(page.getByTestId("invoice-issue-error")).toContainText("основание");

    await page.getByTestId("invoice-line-vat-basis").click();
    await page.getByRole("option").first().click();
    const saved = page.waitForResponse(
      (r) => r.url().includes(`/api/invoices/${draftId}`) && r.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: "Запази като чернова" }).click();
    expect((await saved).status()).toBe(200);

    await page.getByTestId("invoice-issue-open").click();
    const issueResp = page.waitForResponse(
      (r) => r.url().includes(`/api/invoices/${draftId}/issue`) && r.request().method() === "POST",
    );
    await page.getByRole("alertdialog").getByRole("button", { name: "Издай" }).click();
    expect((await issueResp).status()).toBe(200);

    const pdf = await page.request.get(`/api/invoices/${draftId}/pdf?copy=0`);
    expect(pdf.status()).toBe(200);
    expect(await pdfText(await pdf.body())).toContain(ZERO_BASIS_FRAGMENT);
  });
});
