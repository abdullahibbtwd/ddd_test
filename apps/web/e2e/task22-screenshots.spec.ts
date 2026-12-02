import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 22 step 8 evidence screenshots at 1440 and 390:
 *   - /settings/company with placeholder warning banner
 *   - invoice draft with 0% line + vat_basis select
 *   - issued invoice with partial credit list (credit-notes section)
 *   - ConfirmDialog partial vs full credit variants
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };
const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../docs/evidence/task-22/screenshots",
);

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

async function findByNumber(page: Page, number: string): Promise<{ id: string }> {
  for (let pageNo = 1; pageNo <= 40; pageNo++) {
    const res = await page.request.get(`/api/invoices?page=${pageNo}&pageSize=50`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as {
      items: Array<{ id: string; number: string | null }>;
      total: number;
    };
    const hit = body.items.find((i) => i.number === number);
    if (hit) return hit;
    if (pageNo * 50 >= body.total) break;
  }
  throw new Error(`Invoice ${number} not found — run seed-e2e-users.ts`);
}

async function findSeededDraft(page: Page): Promise<{ id: string }> {
  for (let pageNo = 1; pageNo <= 40; pageNo++) {
    const res = await page.request.get(`/api/invoices?page=${pageNo}&pageSize=50&status=DRAFT`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { items: Array<{ id: string }>; total: number };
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

test.use({
  consoleGuard: {
    allowApiFailures: [
      { status: 422, url: /\/api\/invoices\/.+\/issue/ },
      { status: 409, url: /\/api\/invoices/ },
    ],
  },
});

test("Task 22 evidence screenshots at 1440 and 390", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone-390",
    "intentional: dual-viewport evidence captured in one desktop run",
  );
  test.setTimeout(300_000);
  mkdirSync(OUT, { recursive: true });

  const shot = async (name: string, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(OUT, name), fullPage: false });
  };

  await login(page);

  // ---- /settings/company with placeholder banner ----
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

    await page.goto("/settings/company");
    await expect(page.getByTestId("company-placeholder-banner")).toBeVisible({
      timeout: 15_000,
    });
    await shot("company-placeholder-banner-1440.png", 1440, 900);
    await shot("company-placeholder-banner-390.png", 390, 844);
  } finally {
    const back = await page.request.patch("/api/company-profile", { data: restore });
    expect(back.status()).toBe(200);
  }

  // ---- draft with 0% line + vat_basis select ----
  const draft = await findSeededDraft(page);
  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByTestId("invoice-draft")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("invoice-line-vat-basis")).toBeVisible();
  await shot("invoice-draft-0pct-vat-basis-1440.png", 1440, 900);
  await shot("invoice-draft-0pct-vat-basis-390.png", 390, 844);

  // ---- issued with partial credit section ----
  const partial = await findByNumber(page, "0000009100");
  await page.goto(`/invoices/${partial.id}`);
  await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("invoice-credit-notes")).toBeVisible();
  await shot("invoice-partial-credit-1440.png", 1440, 900);
  await shot("invoice-partial-credit-390.png", 390, 844);

  // ---- ConfirmDialog: partial vs full (same drive as task22-defects D1) ----
  const dialogTarget = await findByNumber(page, "0000009102");
  await page.goto(`/invoices/${dialogTarget.id}/credit-note`);
  await expect(page.getByTestId("credit-note-form")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("credit-note-reason").fill("E2E screenshot");
  const priceInput = page.getByRole("textbox").nth(2);
  const originalPrice = await priceInput.inputValue();
  await priceInput.fill("10.00");
  await page.getByTestId("credit-note-issue").click();
  const partialDialog = page.getByRole("alertdialog");
  await expect(partialDialog).toContainText("частично");
  await shot("credit-confirm-partial-1440.png", 1440, 900);
  await shot("credit-confirm-partial-390.png", 390, 844);
  await page.keyboard.press("Escape");

  await priceInput.fill(originalPrice);
  await page.getByTestId("credit-note-issue").click();
  const fullDialog = page.getByRole("alertdialog");
  await expect(fullDialog).toContainText("анулирана");
  await shot("credit-confirm-full-1440.png", 1440, 900);
  await shot("credit-confirm-full-390.png", 390, 844);
  await page.keyboard.press("Escape");
});
