import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { VisitItem } from "@ddcrm/shared";
import { VisitInvoiceActions } from "../-visit-invoice-actions";
import { DashboardNotificationsCard } from "@/components/dashboard/notifications-card";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useRouteContext: () => ({ user: { id: "u1", name: "Field" } }),
  Link: ({ children, ...props }: { children: React.ReactNode }) => (
    <a {...props}>{children}</a>
  ),
}));

vi.mock("@/api/generated/mypos/mypos", () => ({
  getInvoiceEposControllerEposPaymentStatusQueryKey: (id: string) => [id],
  useInvoiceEposControllerEposPaymentStatus: () => ({ data: undefined }),
  useInvoiceEposControllerStartEposPayment: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useMyposTerminalsControllerMyTerminals: () => ({
    data: { data: { gatewayConfigured: false, items: [] } },
    isLoading: false,
  }),
}));

vi.mock("@/api/generated/visits/visits", () => ({
  getVisitsControllerGetOneQueryKey: (id: string) => ["visit", id],
}));

vi.mock("@/api/generated/notifications/notifications", () => ({
  getNotificationsControllerMeQueryKey: () => ["notifications", "me"],
  useNotificationsControllerMe: vi.fn(),
  useNotificationsControllerRead: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock("@/api/mutator", () => ({
  apiFetch: vi.fn(),
  isApiRequestError: () => false,
}));

vi.mock("@/lib/error-message", () => ({
  translateApiError: (_t: unknown, code: string) => code,
}));

vi.mock("@/lib/format", () => ({
  formatMoney: (v: string) => v,
}));

vi.mock("@/lib/relative-time", () => ({
  formatRelativeBg: () => "преди малко",
  notificationCopy: (_t: unknown, key: string) => key,
}));

vi.mock("@/components/confirm-dialog", () => ({
  ConfirmDialog: ({
    open,
    children,
    title,
  }: {
    open: boolean;
    children?: React.ReactNode;
    title: string;
  }) => (open ? <div data-testid="confirm">{title}{children}</div> : null),
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { children: React.ReactNode }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

const baseVisit: VisitItem = {
  id: "019a0000-0000-7000-8000-000000000001",
  siteId: "019a0000-0000-7000-8000-000000000002",
  site: {
    id: "019a0000-0000-7000-8000-000000000002",
    name: "Обект",
    clientName: "Клиент",
  },
  visitDate: "2026-11-20",
  treatmentType: "INSECT_CONTROL",
  chargedAmount: 100,
  rateIncludesVat: false,
  subscriptionId: null,
  notes: null,
  status: "ACTIVE",
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
  createdBy: "019a0000-0000-7000-8000-000000000003",
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-20T10:00:00.000Z",
  clientMutationId: "019a0000-0000-7000-8000-000000000004",
  employees: [
    {
      userId: "019a0000-0000-7000-8000-000000000003",
      fullName: "Field",
      role: "LEAD",
    },
  ],
};

describe("Task 25 visit invoice button (server-driven)", () => {
  it("shows issue button when canIssueInvoice is true", () => {
    render(
      <VisitInvoiceActions visit={{ ...baseVisit, canIssueInvoice: true, invoice: null }} />,
    );
    expect(screen.getByTestId("visit-issue-invoice")).toBeTruthy();
  });

  it("hides issue button when canIssueInvoice is false", () => {
    render(
      <VisitInvoiceActions visit={{ ...baseVisit, canIssueInvoice: false, invoice: null }} />,
    );
    expect(screen.queryByTestId("visit-issue-invoice")).toBeNull();
  });

  it("shows number + PDF when invoice exists", () => {
    render(
      <VisitInvoiceActions
        visit={{
          ...baseVisit,
          canIssueInvoice: false,
          invoice: {
            id: "019a0000-0000-7000-8000-000000000099",
            number: "0000000042",
            issuedAt: "2026-11-20T12:00:00.000Z",
          },
        }}
      />,
    );
    expect(screen.getByTestId("visit-invoice-issued")).toBeTruthy();
    expect(screen.getByTestId("visit-invoice-pdf")).toBeTruthy();
    expect(screen.queryByTestId("visit-issue-invoice")).toBeNull();
  });
});

describe("Task 25 dashboard notifications card", () => {
  it("empty state", async () => {
    const { useNotificationsControllerMe } = await import(
      "@/api/generated/notifications/notifications"
    );
    vi.mocked(useNotificationsControllerMe).mockReturnValue({
      data: { data: { items: [], total: 0, page: 1, pageSize: 5 } },
      isLoading: false,
    } as never);

    render(<DashboardNotificationsCard />);
    expect(screen.getByTestId("dashboard-notifications-empty")).toBeTruthy();
  });

  it("loading state", async () => {
    const { useNotificationsControllerMe } = await import(
      "@/api/generated/notifications/notifications"
    );
    vi.mocked(useNotificationsControllerMe).mockReturnValue({
      data: undefined,
      isLoading: true,
    } as never);

    render(<DashboardNotificationsCard />);
    expect(screen.getByTestId("dashboard-notifications-loading")).toBeTruthy();
  });

  it("populated state", async () => {
    const { useNotificationsControllerMe } = await import(
      "@/api/generated/notifications/notifications"
    );
    vi.mocked(useNotificationsControllerMe).mockReturnValue({
      data: {
        data: {
          items: [
            {
              id: "n1",
              kind: "INVOICE_OVERDUE",
              entityId: "inv1",
              titleI18nKey: "kinds.INVOICE_OVERDUE.title",
              createdAt: "2026-11-20T12:00:00.000Z",
            },
          ],
          total: 1,
          page: 1,
          pageSize: 5,
        },
      },
      isLoading: false,
    } as never);

    render(<DashboardNotificationsCard />);
    expect(screen.getByTestId("dashboard-notifications-list")).toBeTruthy();
    expect(screen.getByTestId("dashboard-notification-n1")).toBeTruthy();
  });
});
