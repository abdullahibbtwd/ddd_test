import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PublicPayError } from "@/api/public-pay";
import i18n from "@/i18n";

const router = vi.hoisted(() => ({ search: { current: {} as { result?: string } } }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: unknown }) => ({
    options,
    useParams: () => ({ token: "tok" }),
    useSearch: () => router.search.current,
  }),
}));

const api = vi.hoisted(() => ({ summary: vi.fn(), checkout: vi.fn() }));
vi.mock("@/api/public-pay", async (orig) => ({
  ...(await orig<typeof import("@/api/public-pay")>()),
  fetchPaySummary: api.summary,
  startPayCheckout: api.checkout,
}));

import { Route } from "../pay.$token";

const PayPage = (Route as unknown as { options: { component: () => ReactNode } }).options
  .component;

function summary(state: "PAYABLE" | "PAID" | "UNAVAILABLE") {
  return {
    invoiceNumber: "0000000007",
    clientName: "Клиент ООД",
    amount: "120.00",
    currency: "EUR",
    dueDate: "2026-12-31",
    state,
  };
}

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PayPage />
    </QueryClientProvider>,
  );
}

describe("public pay page", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("bg");
    api.summary.mockReset();
    api.checkout.mockReset();
    router.search.current = {};
  });

  it("shows the invoice, the live amount and a pay button", async () => {
    api.summary.mockResolvedValue(summary("PAYABLE"));
    wrap();
    expect((await screen.findByTestId("pay-amount")).textContent).toMatch(/120/);
    expect(screen.getByTestId("pay-client").textContent).toBe("Клиент ООД");
    expect(screen.getByTestId("pay-button")).toBeTruthy();
    expect(screen.queryByTestId("pay-processing")).toBeNull();
  });

  it("pay button asks the API for a checkout and renders the signed form", async () => {
    const user = userEvent.setup();
    api.summary.mockResolvedValue(summary("PAYABLE"));
    api.checkout.mockResolvedValue({
      checkoutUrl: "https://www.mypos.com/vmp/checkout-test/",
      amount: "120.00",
      invoiceNumber: "0000000007",
      payUrl: "x",
      fields: { IPCmethod: "IPCPurchase", Signature: "abc==" },
    });
    // jsdom does not implement form submission.
    vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => undefined);
    wrap();
    await user.click(await screen.findByTestId("pay-button"));
    const form = await screen.findByTestId("pay-checkout-form");
    expect(form.getAttribute("action")).toBe("https://www.mypos.com/vmp/checkout-test/");
    expect(form.getAttribute("method")?.toLowerCase()).toBe("post");
    expect(form.querySelector('input[name="Signature"]')).toBeTruthy();
    await waitFor(() => expect(HTMLFormElement.prototype.submit).toHaveBeenCalled());
  });

  it("paid invoice shows the paid state and no pay button", async () => {
    api.summary.mockResolvedValue(summary("PAID"));
    wrap();
    expect(await screen.findByTestId("pay-paid")).toBeTruthy();
    expect(screen.queryByTestId("pay-button")).toBeNull();
  });

  it("unavailable invoice cannot be paid", async () => {
    api.summary.mockResolvedValue(summary("UNAVAILABLE"));
    wrap();
    expect(await screen.findByTestId("pay-unavailable")).toBeTruthy();
    expect(screen.queryByTestId("pay-button")).toBeNull();
  });

  it("returning from myPOS (ok) while unpaid shows 'processing'; cancel shows retry notice", async () => {
    api.summary.mockResolvedValue(summary("PAYABLE"));
    router.search.current = { result: "ok" };
    const first = wrap();
    expect(await screen.findByTestId("pay-processing")).toBeTruthy();
    first.unmount();

    router.search.current = { result: "cancel" };
    wrap();
    expect(await screen.findByTestId("pay-cancelled")).toBeTruthy();
    expect(screen.getByTestId("pay-button")).toBeTruthy();
  });

  it("unknown token shows the invalid-link message", async () => {
    api.summary.mockRejectedValue(new PublicPayError(404, "nf"));
    wrap();
    expect(await screen.findByTestId("pay-not-found")).toBeTruthy();
  });
});
