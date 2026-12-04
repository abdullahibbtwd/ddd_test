import { Role } from "@ddcrm/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const roleState = vi.hoisted(() => ({ role: "ADMIN" as string }));

const SITES = vi.hoisted(() =>
  ["s1", "s2"].map((id, i) => ({
    id,
    name: `Обект ${i + 1}`,
    address: `ул. Тест ${i + 1}`,
    status: "ACTIVE",
    monitoringPointsCount: 0,
    client: { id: "c1", name: "Клиент" },
    area: { id: "a1", name: "Център" },
    type: { id: "t1", name: "Ресторант" },
  })),
);

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return {
    ...actual,
    createFileRoute: () => (opts: { component: unknown }) => opts,
    useRouteContext: () => ({
      user: {
        id: "u1",
        email: "u@test.local",
        name: "User",
        role: roleState.role,
        areas: [],
        mustChangePassword: false,
      },
    }),
    useSearch: () => ({}),
    Link: ({ children, ...rest }: { children: ReactNode; [k: string]: unknown }) => (
      <a {...rest}>{children}</a>
    ),
  };
});

vi.mock("@/api/generated/sites/sites", () => ({
  getSitesControllerListQueryKey: () => ["sites"],
  getSitesControllerMapQueryKey: () => ["sites-map"],
  sitesControllerGetOne: vi.fn(),
  useCertifiedEmployeesControllerCertifiedEmployees: () => ({ data: undefined }),
  useCertifiedEmployeesControllerCounts: () => ({ data: undefined }),
  useSitesControllerList: () => ({
    data: { data: { items: SITES, total: SITES.length } },
    isLoading: false,
    isError: false,
  }),
  useSitesControllerMap: () => ({ data: undefined }),
  useSitesControllerCreate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSitesControllerUpdate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSitesControllerDuplicates: () => ({ data: { data: { items: [] } } }),
}));

vi.mock("@/api/generated/subscriptions/subscriptions", () => ({
  getSubscriptionsControllerListQueryKey: () => ["subscriptions"],
  useSubscriptionsControllerCreate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSubscriptionsControllerUpdate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSubscriptionsControllerList: () => ({ data: { data: { items: [] } } }),
}));

vi.mock("@/api/subscriptions-bulk", () => ({ bulkCreateSubscriptions: vi.fn() }));

vi.mock("@/api/generated/clients/clients", () => ({
  useClientsControllerList: () => ({
    data: { data: { items: [], total: 0 } },
    isFetching: false,
  }),
  useClientsControllerDuplicates: () => ({ data: { data: { items: [] } } }),
}));

vi.mock("@/api/generated/areas/areas", () => ({
  useAreasControllerList: () => ({ data: { data: { items: [], total: 0 } } }),
}));

vi.mock("@/api/generated/site-types/site-types", () => ({
  useSiteTypesControllerList: () => ({ data: { data: { items: [] } } }),
}));

vi.mock("@/components/sites-map", () => ({
  SitesMap: () => <div data-testid="sites-map" />,
  SiteLocationPicker: () => <div data-testid="site-location-picker" />,
}));

import { SitesPage } from "../-sites-page";

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SitesPage />
    </QueryClientProvider>,
  );
}

describe("SitesPage bulk subscription bar", () => {
  afterEach(() => {
    roleState.role = Role.ADMIN;
  });

  it("shows the floating bar only after a row is selected and does not open the row drawer", async () => {
    roleState.role = Role.ADMIN;
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByTestId("sites-bulk-sub-bar")).toBeNull();

    const rowBoxes = screen.getAllByTestId("sites-select-row");
    expect(rowBoxes).toHaveLength(2);
    await user.click(rowBoxes[0]!);
    await user.click(rowBoxes[1]!);

    const bar = await screen.findByTestId("sites-bulk-sub-bar");
    expect(bar).toHaveTextContent("2");
    expect(screen.getByTestId("sites-bulk-sub-open")).toBeInTheDocument();
    // Row drawer must not have opened.
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByTestId("sites-bulk-sub-open"));
    expect(await screen.findByTestId("sites-bulk-sub-dialog")).toBeInTheDocument();
  });

  it("select-all header checkbox selects every row on the page", async () => {
    roleState.role = Role.ADMIN;
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId("sites-select-all"));
    expect(await screen.findByTestId("sites-bulk-sub-bar")).toHaveTextContent("2");
  });

  it("hides selection controls for non-admin roles", () => {
    roleState.role = Role.OFFICE;
    renderPage();
    expect(screen.queryByTestId("sites-select-row")).toBeNull();
    expect(screen.queryByTestId("sites-bulk-sub-bar")).toBeNull();
  });
});
