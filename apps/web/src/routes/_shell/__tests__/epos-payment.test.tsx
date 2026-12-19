import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

const api = vi.hoisted(() => ({
  start: vi.fn(),
  terminals: [] as Array<{ id: string; tid: string; label: string; online: boolean }>,
  payment: null as null | {
    id: string;
    status: string;
    amount: string;
    label: string;
    terminalId: string;
    tid: string;
    eposPaymentId: string | null;
    paymentId: string | null;
    createdAt: string;
    completedAt: string | null;
  },
}));

vi.mock("@/api/generated/mypos/mypos", () => ({
  getInvoiceEposControllerEposPaymentStatusQueryKey: (id: string) => [
    `/api/invoices/${id}/epos-payment/status`,
  ],
  useInvoiceEposControllerStartEposPayment: () => ({
    mutateAsync: api.start,
    isPending: false,
  }),
  useInvoiceEposControllerEposPaymentStatus: () => ({
    data: api.payment
      ? {
          data: {
            invoiceNumber: "0000000001",
            outstanding: "120.00",
            gatewayConfigured: true,
            payment: api.payment,
          },
        }
      : { data: { invoiceNumber: "0000000001", outstanding: "120.00", gatewayConfigured: true, payment: null } },
  }),
  useMyposTerminalsControllerMyTerminals: () => ({
    isLoading: false,
    data: { data: { gatewayConfigured: true, items: api.terminals } },
  }),
}));

import { EposCardPayment } from "../-epos-payment";

const TERMINAL_A = { id: "term-a", tid: "80026232", label: "Кола 1", online: true };
const TERMINAL_B = { id: "term-b", tid: "80029999", label: "Офис", online: false };

function wrap(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const STARTED = {
  id: "epos-1",
  status: "PENDING",
  amount: "120.00",
  terminalId: TERMINAL_A.id,
  tid: TERMINAL_A.tid,
  label: TERMINAL_A.label,
  eposPaymentId: "gw-1",
  paymentId: null,
  createdAt: "2026-12-18T10:00:00.000Z",
  completedAt: null,
  invoiceNumber: "0000000001",
};

describe("Carbon Fiscal card payment", () => {
  beforeEach(() => {
    api.start.mockReset();
    api.start.mockResolvedValue({ data: STARTED });
    api.terminals = [TERMINAL_A];
    api.payment = null;
    toasts.success.mockReset();
    toasts.error.mockReset();
  });

  it("sends the payment to the only assigned terminal", async () => {
    const user = userEvent.setup();
    wrap(<EposCardPayment invoiceId="inv-1" mode="inline" onPaid={vi.fn()} />);
    await user.click(screen.getByTestId("epos-payment-open"));
    const radio = (await screen.findByTestId("epos-terminal-80026232")) as HTMLInputElement;
    expect(radio.checked).toBe(true);
    await user.click(screen.getByTestId("epos-payment-confirm"));
    await waitFor(() => expect(api.start).toHaveBeenCalledOnce());
    expect(api.start).toHaveBeenCalledWith({
      id: "inv-1",
      data: { terminalId: "term-a" },
    });
    expect(screen.getByTestId("epos-payment-status").textContent).toContain(
      "Изчакване на плащане...",
    );
  });

  it("defaults the picker to the first terminal", async () => {
    api.terminals = [TERMINAL_A, TERMINAL_B];
    const user = userEvent.setup();
    wrap(<EposCardPayment invoiceId="inv-1" mode="button" />);
    await user.click(screen.getByTestId("epos-payment-open"));
    const first = (await screen.findByTestId("epos-terminal-80026232")) as HTMLInputElement;
    const second = screen.getByTestId("epos-terminal-80029999") as HTMLInputElement;
    expect(first.checked).toBe(true);
    expect(second.checked).toBe(false);
    await user.click(second);
    await user.click(screen.getByTestId("epos-payment-confirm"));
    await waitFor(() =>
      expect(api.start).toHaveBeenCalledWith({
        id: "inv-1",
        data: { terminalId: "term-b" },
      }),
    );
  });

  it("shows success and declined copy from the polled status", () => {
    api.payment = {
      ...STARTED,
      status: "SUCCESS",
      paymentId: "pay-1",
      completedAt: "2026-12-18T10:01:00.000Z",
    };
    const { rerender } = wrap(
      <EposCardPayment invoiceId="inv-1" mode="status" onPaid={vi.fn()} />,
    );
    expect(screen.getByTestId("epos-payment-status").textContent).toContain(
      "Плащането е успешно",
    );

    api.payment = { ...api.payment, status: "DECLINED", paymentId: null, completedAt: null };
    const client = new QueryClient();
    rerender(
      <QueryClientProvider client={client}>
        <EposCardPayment invoiceId="inv-1" mode="status" onPaid={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByTestId("epos-payment-status").textContent).toContain(
      "Плащането е отказано",
    );
  });
});
