import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PaymentLinkResultDtoOutput } from "@/api/generated/model";
import i18n from "@/i18n";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const api = vi.hoisted(() => ({
  create: vi.fn(),
  status: { current: null as unknown },
}));

vi.mock("@/api/generated/mypos/mypos", () => ({
  getInvoicePaymentLinkControllerPaymentLinkStatusQueryKey: (id: string) => [
    `/api/invoices/${id}/payment-link/status`,
  ],
  useInvoicePaymentLinkControllerCreatePaymentLink: () => ({
    mutateAsync: api.create,
    isPending: false,
  }),
  useInvoicePaymentLinkControllerPaymentLinkStatus: () => ({
    data: api.status.current ? { data: api.status.current } : undefined,
  }),
}));

import {
  InvoicePaymentLinkButton,
  InvoicePaymentLinkPanel,
} from "../-invoice-payment-link";

const PAY_URL = "https://crm.example.test/pay/abcDEF123_-token";

const RESULT: PaymentLinkResultDtoOutput = {
  checkoutUrl: "https://www.mypos.com/vmp/checkout-test/",
  amount: "120.00",
  invoiceNumber: "0000000001",
  payUrl: PAY_URL,
  fields: { IPCmethod: "IPCPurchase", OrderID: "0000000001", Signature: "abc==" },
};

function status(lastLink: { paid: boolean } | null, payUrl: string | null = null) {
  return {
    invoiceNumber: "0000000001",
    outstanding: "120.00",
    gatewayConfigured: true,
    payUrl,
    linkGenerated: lastLink !== null,
    lastLink: lastLink
      ? {
          id: "link-1",
          amount: "120.00",
          createdAt: "2026-12-16T10:00:00.000Z",
          paid: lastLink.paid,
          paidAt: lastLink.paid ? "2026-12-16T10:05:00.000Z" : null,
          transactionRef: lastLink.paid ? "TRN-1" : null,
        }
      : null,
  };
}

function Harness({ onPaid = vi.fn() }: { onPaid?: () => void }) {
  const [result, setResult] = useState<PaymentLinkResultDtoOutput | null>(null);
  return (
    <>
      <InvoicePaymentLinkButton
        invoiceId="inv-1"
        outstanding="120.00"
        clientEmail="billing@client.test"
        onCreated={setResult}
      />
      <InvoicePaymentLinkPanel invoiceId="inv-1" result={result} onPaid={onPaid} />
    </>
  );
}

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("invoice payment link (Task 32)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("bg");
    api.create.mockReset();
    toasts.success.mockReset();
    toasts.error.mockReset();
    api.status.current = status(null);
  });

  it("confirm dialog shows amount and client email; confirming shows the pay-page link", async () => {
    const user = userEvent.setup();
    api.create.mockResolvedValue({ data: RESULT });
    wrap(<Harness />);

    await user.click(screen.getByTestId("invoice-payment-link-open"));
    expect(screen.getByTestId("payment-link-amount").textContent).toMatch(/120/);
    expect(screen.getByTestId("payment-link-client-email").textContent).toBe(
      "billing@client.test",
    );

    await user.click(screen.getByRole("button", { name: "Генерирай линк" }));
    expect(api.create).toHaveBeenCalledWith({ id: "inv-1" });

    const input = (await screen.findByTestId("payment-link-url")) as HTMLInputElement;
    expect(input.value).toBe(PAY_URL);
    expect(input.readOnly).toBe(true);
    expect(screen.getByTestId("payment-link-open-page").getAttribute("href")).toBe(
      PAY_URL,
    );
    expect(screen.queryByTestId("mypos-checkout-form")).toBeNull();
    expect(toasts.success).toHaveBeenCalled();
  });

  it("copy button puts the link on the clipboard", async () => {
    const user = userEvent.setup();
    api.status.current = status(null, PAY_URL);
    wrap(<InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={vi.fn()} />);
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    await user.click(screen.getByTestId("payment-link-copy"));
    expect(writeText).toHaveBeenCalledWith(PAY_URL);
    expect(toasts.success).toHaveBeenCalledWith("Линкът е копиран.");
  });

  it("shows an API error (e.g. already paid) instead of the form", async () => {
    const user = userEvent.setup();
    const { ApiRequestError } = await import("@/api/mutator");
    api.create.mockRejectedValue(
      new ApiRequestError(422, { code: "INVOICE_ALREADY_PAID", message: "paid" }),
    );
    wrap(<Harness />);
    await user.click(screen.getByTestId("invoice-payment-link-open"));
    await user.click(screen.getByRole("button", { name: "Генерирай линк" }));
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith("Фактурата вече е платена изцяло."),
    );
    expect(screen.queryByTestId("mypos-checkout-form")).toBeNull();
  });

  it("shows the link whenever it exists (e.g. created by an e-mail), even after a reload", () => {
    api.status.current = status(null, PAY_URL);
    wrap(<InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={vi.fn()} />);
    expect((screen.getByTestId("payment-link-url") as HTMLInputElement).value).toBe(
      PAY_URL,
    );
    expect(screen.queryByTestId("payment-link-pending")).toBeNull();
  });

  it("renders nothing when no link was ever generated", () => {
    wrap(<InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={vi.fn()} />);
    expect(screen.queryByTestId("invoice-payment-link-panel")).toBeNull();
  });

  it("pending payment (after reload) shows waiting state and the link", () => {
    api.status.current = status({ paid: false }, PAY_URL);
    wrap(<InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={vi.fn()} />);
    expect(screen.getByTestId("payment-link-pending")).toBeTruthy();
    expect(screen.queryByTestId("mypos-checkout-form")).toBeNull();
  });

  it("announces 'payment confirmed' once when the webhook arrives and refreshes the invoice", async () => {
    const onPaid = vi.fn();
    api.status.current = status({ paid: false }, PAY_URL);
    const client = new QueryClient();
    // A fresh element each time, otherwise React bails out of the re-render.
    const tree = () => (
      <QueryClientProvider client={client}>
        <InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={onPaid} />
      </QueryClientProvider>
    );
    const { rerender } = render(tree());
    expect(screen.getByTestId("payment-link-pending")).toBeTruthy();

    api.status.current = status({ paid: true });
    rerender(tree());
    await waitFor(() => expect(screen.getByTestId("payment-link-paid")).toBeTruthy());
    expect(onPaid).toHaveBeenCalledTimes(1);
    expect(toasts.success).toHaveBeenCalledWith("Плащането е потвърдено.");

    rerender(tree());
    expect(onPaid).toHaveBeenCalledTimes(1);
  });

  it("an already-paid link on first load does not re-announce", () => {
    const onPaid = vi.fn();
    api.status.current = status({ paid: true });
    wrap(<InvoicePaymentLinkPanel invoiceId="inv-1" result={null} onPaid={onPaid} />);
    expect(screen.getByTestId("payment-link-paid")).toBeTruthy();
    expect(onPaid).not.toHaveBeenCalled();
  });
});
