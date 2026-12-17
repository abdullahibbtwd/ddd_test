import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InvoiceItemDtoOutput } from "@/api/generated/model";
import { ConfirmDialog } from "@/components/confirm-dialog";
import i18n from "@/i18n";

// ---- module mocks -----------------------------------------------------------

const invoiceDetail = vi.hoisted(() => ({
  current: null as unknown,
}));
const companyProfile = vi.hoisted(() => ({
  current: null as unknown,
  mutateAsync: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  // Route files call createFileRoute(path)({ component }); expose the component.
  createFileRoute: () => (options: { component: unknown }) => ({
    options,
    useParams: () => ({ id: "inv-1" }),
  }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useNavigate: () => vi.fn(),
}));

vi.mock("@/api/generated/clients/clients", () => ({
  useClientsControllerList: () => ({ data: { data: { items: [] } }, isFetching: false }),
}));
vi.mock("@/api/generated/sites/sites", () => ({
  sitesControllerList: vi.fn(async () => ({ data: { items: [] } })),
}));
vi.mock("@/api/generated/visits/visits", () => ({
  visitsControllerList: vi.fn(async () => ({ data: { items: [] } })),
}));
vi.mock("@/api/generated/invoices/invoices", () => ({
  useInvoicesControllerGetOne: () => ({
    data: { data: invoiceDetail.current },
    isLoading: false,
  }),
}));
vi.mock("@/api/invoices-documents", () => ({
  createCreditNote: vi.fn(),
}));
vi.mock("@/api/generated/company-profile/company-profile", () => ({
  getCompanyProfileControllerGetQueryKey: () => ["company-profile"],
  useCompanyProfileControllerGet: () => ({
    data: { data: companyProfile.current },
    isLoading: false,
    isError: false,
  }),
  useCompanyProfileControllerUpdate: () => ({ mutateAsync: companyProfile.mutateAsync }),
}));

import { InvoiceForm } from "../-invoice-form";
import { Route as CreditNoteRoute } from "../invoices_.$id_.credit-note";
import { Route as CompanyRoute } from "../settings.company";

function wrap(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

type Component = () => ReactNode;
const componentOf = (route: unknown): Component =>
  (route as { options: { component: Component } }).options.component;

// ---- vat_basis select visibility ---------------------------------------------

function invoiceWithLines(
  lines: Array<{ id: string; vatRate: string; vatBasis: string | null }>,
): InvoiceItemDtoOutput {
  return {
    id: "inv-1",
    clientId: "11111111-1111-4111-8111-111111111111",
    client: { id: "11111111-1111-4111-8111-111111111111", name: "Клиент" },
    notes: null,
    visits: [],
    lines: lines.map((l, i) => ({
      id: l.id,
      lineNo: i + 1,
      description: `Ред ${i + 1}`,
      quantity: "1.000",
      unitPrice: "10.00",
      vatRate: l.vatRate,
      lineTotal: "10.00",
      vatAmount: "0.00",
      vatBasis: l.vatBasis,
    })),
  } as unknown as InvoiceItemDtoOutput;
}

describe("invoice form — vat_basis select (Task 22 D6)", () => {
  it("is hidden for 20% lines", () => {
    wrap(
      <InvoiceForm
        mode="edit"
        primaryLabel="Запази"
        onSubmit={() => undefined}
        initial={invoiceWithLines([{ id: "l1", vatRate: "20.00", vatBasis: null }])}
      />,
    );
    expect(screen.queryByTestId("invoice-line-vat-basis")).toBeNull();
  });

  it("is shown only for the 0% line and keeps a saved basis", () => {
    wrap(
      <InvoiceForm
        mode="edit"
        primaryLabel="Запази"
        onSubmit={() => undefined}
        initial={invoiceWithLines([
          { id: "l1", vatRate: "20.00", vatBasis: null },
          { id: "l2", vatRate: "0.00", vatBasis: "чл. 113, ал. 9 ЗДДС" },
        ])}
      />,
    );
    const selects = screen.getAllByTestId("invoice-line-vat-basis");
    expect(selects).toHaveLength(1);
    // A saved basis means the Radix trigger is not in its placeholder state.
    expect(selects[0]).not.toHaveAttribute("data-placeholder");
  });

  it("shows the placeholder when a 0% draft line has no basis yet", () => {
    wrap(
      <InvoiceForm
        mode="edit"
        primaryLabel="Запази"
        onSubmit={() => undefined}
        initial={invoiceWithLines([{ id: "l1", vatRate: "0.00", vatBasis: null }])}
      />,
    );
    const trigger = screen.getByTestId("invoice-line-vat-basis");
    expect(trigger).toHaveAttribute("data-placeholder");
    expect(trigger).toHaveTextContent(i18n.t("fields.vatBasisPlaceholder", { ns: "invoices" }));
  });

  it("appears after switching a line's VAT rate to 0% and disappears again", async () => {
    const user = userEvent.setup();
    wrap(
      <InvoiceForm
        mode="edit"
        primaryLabel="Запази"
        onSubmit={() => undefined}
        initial={invoiceWithLines([{ id: "l1", vatRate: "20.00", vatBasis: null }])}
      />,
    );
    expect(screen.queryByTestId("invoice-line-vat-basis")).toBeNull();

    // Radix Select needs pointer-capture stubs under jsdom.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => undefined;
    Element.prototype.scrollIntoView ??= () => undefined;

    await user.click(screen.getByTestId("invoice-line-vat"));
    await user.click(await screen.findByRole("option", { name: /^0\s?%/ }));
    await waitFor(() => expect(screen.getByTestId("invoice-line-vat-basis")).toBeInTheDocument());

    await user.click(screen.getByTestId("invoice-line-vat"));
    await user.click(await screen.findByRole("option", { name: /^20\s?%/ }));
    await waitFor(() => expect(screen.queryByTestId("invoice-line-vat-basis")).toBeNull());
  });
});

// ---- credit note partial vs full dialog copy ---------------------------------

const PARTIAL_TITLE = "Издаване на частично кредитно известие?";
const PARTIAL_DESCRIPTION =
  "Остатъкът по фактурата ще намалее с посочената сума. Оригиналната фактура остава издадена.";
const FULL_TITLE = "Издаване на кредитно известие?";
const FULL_DESCRIPTION =
  "Оригиналната фактура ще бъде маркирана като анулирана с кредитно известие. Номерът се задава при издаване.";

describe("credit note ConfirmDialog copy (Task 22 D1)", () => {
  it("i18n keys carry the exact partial and full copy", () => {
    expect(i18n.t("creditNotePartialTitle", { ns: "invoices" })).toBe(PARTIAL_TITLE);
    expect(i18n.t("creditNotePartialDescription", { ns: "invoices" })).toBe(PARTIAL_DESCRIPTION);
    expect(i18n.t("creditNoteFullTitle", { ns: "invoices" })).toBe(FULL_TITLE);
    expect(i18n.t("creditNoteFullDescription", { ns: "invoices" })).toBe(FULL_DESCRIPTION);
    // Partial copy must not claim the invoice is cancelled; full copy must.
    expect(PARTIAL_DESCRIPTION).not.toMatch(/анулирана/);
    expect(PARTIAL_DESCRIPTION).toMatch(/остава издадена/);
    expect(FULL_DESCRIPTION).toMatch(/анулирана/);
  });

  it("renders in a ConfirmDialog", () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={() => undefined}
        title={PARTIAL_TITLE}
        description={PARTIAL_DESCRIPTION}
        confirmLabel="Издай"
        onConfirm={() => undefined}
      />,
    );
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(PARTIAL_TITLE)).toBeInTheDocument();
    expect(within(dialog).getByText(PARTIAL_DESCRIPTION)).toBeInTheDocument();
  });

  describe("credit-note page", () => {
    beforeEach(() => {
      invoiceDetail.current = {
        id: "inv-1",
        number: "0000000100",
        grossAmount: "144.00",
        issuedAt: "2026-10-01T10:00:00.000Z",
        snapshot: { legalName: "Клиент ЕООД" },
        lines: [
          {
            description: "Услуга",
            quantity: "1.000",
            unitPrice: "120.00",
            vatRate: "20.00",
            lineTotal: "120.00",
            vatBasis: null,
          },
        ],
      };
    });

    async function openDialog(unitPrice: string) {
      const user = userEvent.setup();
      const Page = componentOf(CreditNoteRoute);
      render(<Page />);
      const inputs = screen.getAllByRole("textbox");
      // description, quantity, unitPrice, vatRate, then reason
      const priceInput = inputs[2]!;
      await user.clear(priceInput);
      await user.type(priceInput, unitPrice);
      await user.type(screen.getByTestId("credit-note-reason"), "Корекция на сумата");
      await user.click(screen.getByTestId("credit-note-issue"));
      return await screen.findByRole("alertdialog");
    }

    it("partial amount → partial title/description (original stays issued)", async () => {
      const dialog = await openDialog("20.00"); // 24.00 gross of 144.00
      expect(within(dialog).getByText(PARTIAL_TITLE)).toBeInTheDocument();
      expect(within(dialog).getByText(PARTIAL_DESCRIPTION)).toBeInTheDocument();
      expect(within(dialog).queryByText(FULL_DESCRIPTION)).toBeNull();
    });

    it("full amount (gross equals original) → full-cancellation copy", async () => {
      const dialog = await openDialog("120.00"); // 144.00 gross = original
      expect(within(dialog).getByText(FULL_TITLE)).toBeInTheDocument();
      expect(within(dialog).getByText(FULL_DESCRIPTION)).toBeInTheDocument();
      expect(within(dialog).queryByText(PARTIAL_DESCRIPTION)).toBeNull();
    });
  });
});

// ---- company profile form validation -----------------------------------------

describe("company profile form (Task 22 D5)", () => {
  const real = {
    id: "default",
    legalName: "Тест ДД ЕООД",
    eik: "175374414",
    vatNumber: "BG175374414",
    registeredAddress: "гр. Пловдив, бул. Христо Ботев 55",
    mol: "Георги Петров",
    iban: "BG80BNBG96611020345678",
    bankName: "Банка ДСК АД",
    logoFileId: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
    updatedBy: "u1",
    isPlaceholder: false,
  };

  beforeEach(() => {
    companyProfile.mutateAsync.mockReset();
    companyProfile.mutateAsync.mockResolvedValue({});
  });

  it("placeholder profile: banner shown, blank form, required errors block save", async () => {
    companyProfile.current = {
      ...real,
      legalName: "Настройте фирмените данни",
      eik: "000000000",
      isPlaceholder: true,
    };
    const user = userEvent.setup();
    const Page = componentOf(CompanyRoute);
    wrap(<Page />);

    expect(screen.getByTestId("company-placeholder-banner")).toBeInTheDocument();
    expect(screen.getByTestId("company-legal-name")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: /запази/i }));
    const required = i18n.t("errors.required", { ns: "company" });
    expect((await screen.findAllByText(required)).length).toBe(6);
    expect(companyProfile.mutateAsync).not.toHaveBeenCalled();
  });

  it("configured profile: prefilled, no banner, valid save sends trimmed body", async () => {
    companyProfile.current = real;
    const user = userEvent.setup();
    const Page = componentOf(CompanyRoute);
    wrap(<Page />);

    expect(screen.queryByTestId("company-placeholder-banner")).toBeNull();
    expect(screen.getByTestId("company-legal-name")).toHaveValue("Тест ДД ЕООД");

    await user.clear(screen.getByTestId("company-vat-number"));
    await user.clear(screen.getByTestId("company-legal-name"));
    await user.type(screen.getByTestId("company-legal-name"), "  Нова Фирма ЕООД  ");
    await user.click(screen.getByRole("button", { name: /запази/i }));

    await waitFor(() => expect(companyProfile.mutateAsync).toHaveBeenCalledTimes(1));
    expect(companyProfile.mutateAsync.mock.calls[0]![0]).toEqual({
      data: {
        legalName: "Нова Фирма ЕООД",
        eik: "175374414",
        vatNumber: null, // optional → null when blank
        registeredAddress: real.registeredAddress,
        mol: real.mol,
        iban: real.iban,
        bankName: real.bankName,
        phone: null,
        email: null,
      },
    });
  });

  it("a single blank required field blocks save and shows one error", async () => {
    companyProfile.current = real;
    const user = userEvent.setup();
    const Page = componentOf(CompanyRoute);
    wrap(<Page />);

    await user.clear(screen.getByTestId("company-iban"));
    await user.click(screen.getByRole("button", { name: /запази/i }));
    expect(await screen.findAllByText(i18n.t("errors.required", { ns: "company" }))).toHaveLength(1);
    expect(companyProfile.mutateAsync).not.toHaveBeenCalled();
  });
});
