import { AgreementServiceType } from "@ddcrm/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import bgAgreements from "@/i18n/locales/bg/agreements.json";
import enAgreements from "@/i18n/locales/en/agreements.json";

const listSpy = vi.fn();

vi.mock("@tanstack/react-router", async () => {
  const actual = await vi.importActual<typeof import("@tanstack/react-router")>(
    "@tanstack/react-router",
  );
  return { ...actual, useSearch: () => ({}) };
});

vi.mock("@/api/generated/agreements/agreements", () => ({
  getAgreementsControllerListQueryKey: () => ["/api/agreements"],
  useAgreementsControllerCreate: () => ({ mutateAsync: vi.fn() }),
  useAgreementsControllerRenew: () => ({ mutateAsync: vi.fn() }),
  useAgreementsControllerUpdate: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAgreementsControllerList: (params: unknown) => {
    listSpy(params);
    return {
      isLoading: false,
      data: {
        data: {
          total: 1,
          items: [
            {
              id: "a1",
              clientName: "Клиент ЕООД",
              siteName: "Обект 1",
              serviceType: "FOOD_SAMPLING",
              expiresAt: "2027-01-31",
              contractValue: "120.00",
              status: "ACTIVE",
              storedStatus: "ACTIVE",
            },
          ],
        },
      },
    };
  },
}));
vi.mock("@/api/generated/clients/clients", () => ({
  useClientsControllerList: () => ({ data: { data: { items: [] } } }),
}));
vi.mock("@/api/generated/sites/sites", () => ({
  useSitesControllerList: () => ({ data: { data: { items: [] } } }),
}));

import { Route } from "../agreements";

const Page = Route.options.component as React.ComponentType;

function renderPage() {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  // Radix Select needs these in jsdom.
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.setPointerCapture = () => undefined;
  window.HTMLElement.prototype.releasePointerCapture = () => undefined;
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});

describe("agreements service type (Task 23)", () => {
  it("has Bulgarian labels for every AgreementServiceType in bg and en locales", () => {
    expect(bgAgreements.serviceType).toEqual({
      SMS: "СЖП",
      FOOD_SAMPLING: "Вземане на проби от храна",
      OTHER: "Друго",
    });
    for (const value of Object.values(AgreementServiceType)) {
      expect(bgAgreements.serviceType[value]).toBeTruthy();
      expect(enAgreements.serviceType[value]).toBeTruthy();
    }
  });

  it("shows a service-type column with the translated label", () => {
    renderPage();
    expect(screen.getByRole("columnheader", { name: "Услуга" })).toBeInTheDocument();
    expect(screen.getByTestId("agreement-service-type")).toHaveTextContent(
      "Вземане на проби от храна",
    );
  });

  it("filter select offers all AgreementServiceType options and no legacy ServiceType", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId("agreements-filter-service"));
    const listbox = await screen.findByRole("listbox");
    const options = within(listbox)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["Всички услуги", "СЖП", "Вземане на проби от храна", "Друго"]);
  });

  it("filtering sends serviceType to the list query", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId("agreements-filter-service"));
    await user.click(await screen.findByRole("option", { name: "СЖП" }));
    const lastParams = listSpy.mock.calls.at(-1)?.[0] as { serviceType?: string };
    expect(lastParams.serviceType).toBe("SMS");
  });

  it("create drawer defaults to СЖП and lists the same three options", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByTestId("agreements-new"));
    const drawer = await screen.findByRole("dialog");
    // client, site, service type (FormField label does not reach the Radix trigger).
    const trigger = within(drawer).getAllByRole("combobox")[2]!;
    expect(trigger).toHaveTextContent("СЖП");
    await user.click(trigger);
    const options = within(await screen.findByRole("listbox"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(options).toEqual(["СЖП", "Вземане на проби от храна", "Друго"]);
  });
});
