import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "@/i18n";
import { Drawer } from "@/components/drawer";

function Harness({ onOpenChange, dirty }: { onOpenChange: (o: boolean) => void; dirty?: boolean }) {
  return (
    <div>
      <button type="button">outside</button>
      <Drawer open onOpenChange={onOpenChange} title="Нов запис" dirty={dirty}>
        <input aria-label="Име" />
      </Drawer>
    </div>
  );
}

describe("Drawer dirty guard (D21)", () => {
  it("shows no hint and closes on outside click while pristine", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<Harness onOpenChange={onOpenChange} />);
    expect(screen.queryByTestId("drawer-dirty-hint")).not.toBeInTheDocument();
    await user.click(document.body);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("after typing, shows the muted hint and an outside click does not close", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<Harness onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText("Име"), "x");
    expect(screen.getByTestId("drawer-dirty-hint")).toHaveTextContent(
      "Затворете с бутона X или Запази",
    );
    await user.click(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("the X button still closes a dirty drawer", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<Harness onOpenChange={onOpenChange} dirty />);
    await user.click(screen.getByRole("button", { name: "Затвори" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("an explicit dirty={false} disables the auto-detection", async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<Harness onOpenChange={onOpenChange} dirty={false} />);
    await user.type(screen.getByLabelText("Име"), "x");
    expect(screen.queryByTestId("drawer-dirty-hint")).not.toBeInTheDocument();
  });
});
