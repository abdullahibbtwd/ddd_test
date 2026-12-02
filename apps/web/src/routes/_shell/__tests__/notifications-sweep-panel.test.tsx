import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "@/api/mutator";
import { NotificationSweepPanel } from "../-notifications-sweep-panel";

const sweepMock = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock("@/api/notifications-sweep", () => ({ runNotificationSweep: sweepMock }));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <NotificationSweepPanel />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sweepMock.mockReset();
  toastError.mockReset();
});

describe("notifications sweep panel (Task 23)", () => {
  it("shows the schedule and a primary 'Изпълни сега' button", () => {
    renderPanel();
    expect(screen.getByTestId("notifications-sweep-schedule")).toHaveTextContent(
      "Автоматично всеки ден в 07:00 София",
    );
    expect(screen.getByRole("button", { name: "Изпълни сега" })).toBeEnabled();
  });

  it("calls the sweep endpoint and shows created counts per kind and e-mails", async () => {
    sweepMock.mockResolvedValue({
      data: {
        created: 5,
        byKind: { CERTIFICATE_EXPIRING: 3, INVOICE_OVERDUE: 2 },
        emails: 4,
      },
    });
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Изпълни сега" }));

    await waitFor(() => expect(screen.getByTestId("notifications-sweep-result")).toBeInTheDocument());
    expect(sweepMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("notifications-sweep-created")).toHaveTextContent(
      "Създадени известия: 5",
    );
    const byKind = screen.getByTestId("notifications-sweep-by-kind");
    expect(byKind).toHaveTextContent("Здравен сертификат изтича: 3");
    expect(byKind).toHaveTextContent("Просрочена фактура: 2");
    expect(screen.getByTestId("notifications-sweep-emails")).toHaveTextContent(
      "Изпратени имейли: 4",
    );
  });

  it("works when the API omits byKind", async () => {
    sweepMock.mockResolvedValue({ data: { created: 0, emails: 0 } });
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Изпълни сега" }));
    await waitFor(() => expect(screen.getByTestId("notifications-sweep-created")).toBeInTheDocument());
    expect(screen.queryByTestId("notifications-sweep-by-kind")).not.toBeInTheDocument();
  });

  it("shows a Bulgarian error toast when the sweep is forbidden", async () => {
    sweepMock.mockRejectedValue(
      new ApiRequestError(403, { code: "SWEEP_TRIGGER_FORBIDDEN", message: "no" } as never),
    );
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("button", { name: "Изпълни сега" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError).toHaveBeenCalledWith(
      "Само администратор може да стартира проверката за известия.",
    );
    expect(screen.queryByTestId("notifications-sweep-result")).not.toBeInTheDocument();
  });

  it("«Без имейли» passes noEmail to the sweep call (parking 2)", async () => {
    sweepMock.mockResolvedValue({ data: { created: 1, emails: 0 } });
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("checkbox", { name: "Без имейли" }));
    await user.click(screen.getByRole("button", { name: "Изпълни сега" }));
    await waitFor(() => expect(sweepMock).toHaveBeenCalledWith({ noEmail: true }));
  });
});
