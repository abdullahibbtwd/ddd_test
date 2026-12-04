import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  resolve: vi.fn(),
}));

vi.mock("@/api/rambo-import", () => ({
  listImportReview: api.list,
  resolveImportReview: api.resolve,
}));

vi.mock("@/api/generated/areas/areas", () => ({
  useAreasControllerList: () => ({
    data: { data: { items: [{ id: "a1", name: "Център" }], total: 1 } },
  }),
}));

vi.mock("@/api/generated/site-types/site-types", () => ({
  useSiteTypesControllerList: () => ({ data: { data: { items: [] } } }),
}));

vi.mock("../-client-search-filter", () => ({
  ClientSearchFilter: () => <div data-testid="import-review-client-search" />,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { ImportReviewDrawer } from "../-import-review-drawer";

const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  batchId: "22222222-2222-4222-8222-222222222222",
  rowNumber: 7,
  entityType: "SITE" as const,
  rawData: { firmName: "Тест ООД", eikRaw: "", siteAddress: "ул. Витоша 1" },
  issue: "CLIENT_NOT_FOUND",
  resolution: "MANUAL_REQUIRED" as const,
};

describe("ImportReviewDrawer", () => {
  beforeEach(() => {
    api.list.mockReset();
    api.resolve.mockReset();
  });

  it("lists rows, resolves one with createClient, then shows the empty state", async () => {
    api.list.mockResolvedValue({ data: { items: [ROW], total: 1 } });
    api.resolve.mockResolvedValue({ data: { review: ROW, clientId: "c", siteId: "s" } });
    const onTotal = vi.fn();
    const user = userEvent.setup();

    render(<ImportReviewDrawer open onOpenChange={() => undefined} onTotalChange={onTotal} />);

    expect(await screen.findByTestId("import-review-drawer")).toBeInTheDocument();
    expect(await screen.findByText("Тест ООД")).toBeInTheDocument();
    expect(screen.getByText("Клиентът не е намерен")).toBeInTheDocument();

    await user.click(screen.getByText("Тест ООД"));
    expect(screen.getByTestId("import-review-submit")).toBeDisabled();

    await user.click(screen.getByTestId("import-review-create-client"));
    await user.click(screen.getByTestId("import-review-submit"));

    await waitFor(() =>
      expect(api.resolve).toHaveBeenCalledWith(ROW.id, { createClient: true }),
    );
    expect(await screen.findByText(/Няма неразрешени редове/)).toBeInTheDocument();
    expect(onTotal).toHaveBeenLastCalledWith(0);
  });
});
