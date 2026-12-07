import { expect, test, type Page } from "./fixtures.js";

/**
 * Task 29: a newly issued partial credit note must leave the original ISSUED,
 * and a failed form must surface the API message in the error toast.
 */

const ADMIN = { email: "admin@e2e.local", password: "E2eAdminPass1!" };

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Имейл").fill(ADMIN.email);
  await page.getByLabel("Парола", { exact: true }).fill(ADMIN.password);
  await page.getByRole("button", { name: "Вход" }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes("/login"));
}

test.use({
  consoleGuard: {
    allowApiFailures: [{ status: 422, url: /\/api\/cash-handovers/ }],
  },
});

test("H1: a new partial credit note leaves the invoice ISSUED with the reduced outstanding", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone-390", "mutating flow runs once on desktop");
  test.setTimeout(90_000);
  await login(page);

  const clients = await page.request.get("/api/clients?page=1&pageSize=5");
  expect(clients.ok()).toBeTruthy();
  const clientId = (
    (await clients.json()) as { items: Array<{ id: string }> }
  ).items[0]?.id;
  if (!clientId) throw new Error("No client in the e2e database");

  const draft = await page.request.post("/api/invoices", {
    data: {
      clientId,
      lines: [
        {
          description: "Task 29 частично КИ",
          quantity: "1",
          unitPrice: "100.00",
          vatRate: "20",
        },
      ],
    },
  });
  expect(draft.ok()).toBeTruthy();
  const invoiceId = ((await draft.json()) as { id: string }).id;

  const issued = await page.request.post(`/api/invoices/${invoiceId}/issue`, { data: {} });
  expect(issued.ok()).toBeTruthy();
  const issuedBody = (await issued.json()) as { status: string; grossAmount: string };
  expect(issuedBody.status).toBe("ISSUED");
  expect(issuedBody.grossAmount).toBe("120.00");

  const credit = await page.request.post(`/api/invoices/${invoiceId}/credit-note`, {
    data: {
      referencesInvoiceId: invoiceId,
      reason: "Частично намаление по задача 29",
      lines: [
        {
          description: "Частично кредитно известие",
          quantity: "1",
          unitPrice: "40.00",
          vatRate: "20",
        },
      ],
    },
  });
  expect(credit.ok()).toBeTruthy();

  const after = await page.request.get(`/api/invoices/${invoiceId}`);
  expect(after.ok()).toBeTruthy();
  const body = (await after.json()) as { status: string; outstanding: string };
  expect(body.status).toBe("ISSUED");
  expect(body.outstanding).toBe("72.00");

  await page.goto(`/invoices/${invoiceId}`);
  await expect(page.getByTestId("invoice-issued")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("invoice-cancelled-banner")).toHaveCount(0);
  await expect(page.getByTestId("invoice-outstanding-line")).toContainText("72,00");
});

test("M1: a 422 from the cash handover form shows the API message in a red toast", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === "phone-390", "toast flow runs once on desktop");
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/cash");
  await page.getByTestId("cash-handover-open").click();

  const employee = page.getByTestId("handover-employee");
  await employee.click();
  await page.getByRole("option").first().click();
  await page.getByTestId("handover-amount").fill("999999.99");
  await page.getByTestId("handover-save").click();

  const toast = page.locator("[data-sonner-toast]").filter({
    hasText: "Сумата за предаване надвишава наличната каса.",
  });
  await expect(toast.first()).toBeVisible({ timeout: 10_000 });
  await expect(toast.first()).toHaveCSS("opacity", "1");
});
