import type { BatchCreateResult } from "@ddcrm/shared";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BatchCreateResultView } from "../-invoice-batch-drawer";

const INV_1 = "019a0000-0000-7000-8000-000000000101";
const INV_2 = "019a0000-0000-7000-8000-000000000102";
const SITE_1 = "019a0000-0000-7000-8000-000000000201";
const SITE_2 = "019a0000-0000-7000-8000-000000000202";
const SITE_3 = "019a0000-0000-7000-8000-000000000203";
const SITE_4 = "019a0000-0000-7000-8000-000000000204";

const RESULT: BatchCreateResult = {
  created: 2,
  skipped: 2,
  siteIds: [SITE_1, SITE_2],
  createdIds: [INV_1, INV_2],
  createdItems: [
    { invoiceId: INV_1, siteId: SITE_1, clientName: "Алфа ЕООД", siteName: "Склад 1" },
    { invoiceId: INV_2, siteId: SITE_2, clientName: "Бета ООД", siteName: "Офис" },
  ],
  dueSkipped: [
    { siteId: SITE_3, reason: "NOT_DUE", clientName: "Гама АД", siteName: "Цех" },
    {
      siteId: SITE_4,
      reason: "NO_ACTIVE_SUBSCRIPTION",
      clientName: "Делта ЕТ",
      siteName: "Магазин",
    },
  ],
  failedItems: [{ siteId: SITE_2, reason: "Липсват данни", clientName: "Бета ООД", siteName: "Офис" }],
};

function renderResult(result: BatchCreateResult) {
  return render(
    <BatchCreateResultView
      result={result}
      selected={new Set([INV_1, INV_2])}
      onSelectedChange={() => undefined}
    />,
  );
}

describe("batch create result (Task 23)", () => {
  it("shows created rows as client — site names, never raw ids", () => {
    renderResult(RESULT);
    expect(screen.getByTestId("batch-result-created")).toHaveTextContent("Създадени: 2");
    const list = screen.getByTestId("batch-created-list");
    expect(within(list).getByText("Алфа ЕООД — Склад 1")).toBeInTheDocument();
    expect(within(list).getByText("Бета ООД — Офис")).toBeInTheDocument();
    expect(list).not.toHaveTextContent(INV_1);
    expect(list).not.toHaveTextContent(SITE_1);
  });

  it("shows skipped count with Bulgarian reasons (not due / no subscription)", () => {
    renderResult(RESULT);
    const skipped = screen.getByTestId("batch-result-skipped");
    expect(skipped).toHaveTextContent("Пропуснати: 2");
    expect(skipped).toHaveTextContent("Гама АД — Цех · Месецът не е дължим");
    expect(skipped).toHaveTextContent("Делта ЕТ — Магазин · Няма активен абонамент");
    expect(skipped).not.toHaveTextContent(SITE_3);
  });

  it("shows failed items only when there are any", () => {
    const { unmount } = renderResult(RESULT);
    expect(screen.getByTestId("batch-result-failed")).toHaveTextContent("Неуспешни: 1");
    expect(screen.getByTestId("batch-result-failed")).toHaveTextContent("Бета ООД — Офис");
    unmount();

    renderResult({ ...RESULT, failedItems: [] });
    expect(screen.queryByTestId("batch-result-failed")).not.toBeInTheDocument();
  });

  it("keeps raw ids only inside the collapsed details", () => {
    renderResult(RESULT);
    const details = screen.getByTestId("batch-result-ids") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details).toHaveTextContent(INV_1);
    expect(details).toHaveTextContent(SITE_2);
    expect(screen.getByTestId("batch-created-list")).not.toHaveTextContent(INV_2);
  });

  it("falls back to a neutral label when names are missing", () => {
    renderResult({
      created: 1,
      skipped: 0,
      siteIds: [SITE_1],
      createdIds: [INV_1],
      createdItems: [{ invoiceId: INV_1, siteId: SITE_1 }],
    });
    expect(screen.getByTestId("batch-created-list")).toHaveTextContent("Обект без име");
    expect(screen.getByTestId("batch-created-list")).not.toHaveTextContent(INV_1);
    expect(screen.queryByTestId("batch-result-skipped")).not.toBeInTheDocument();
  });
});
