import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from "../action-menu";

function setup(onSelect = vi.fn()) {
  render(
    <div>
      <ActionMenu label="More" triggerTestId="trigger">
        <ActionMenuItem data-testid="item-a" onSelect={onSelect}>
          A
        </ActionMenuItem>
        <ActionMenuSeparator />
        <ActionMenuItem asChild data-testid="item-link">
          <a href="/somewhere">Link</a>
        </ActionMenuItem>
      </ActionMenu>
      <button type="button">outside</button>
    </div>,
  );
  return { onSelect, user: userEvent.setup() };
}

describe("ActionMenu", () => {
  it("keeps items hidden until opened, then runs the action and closes", async () => {
    const { onSelect, user } = setup();
    expect(screen.queryByTestId("item-a")).toBeNull();

    await user.click(screen.getByTestId("trigger"));
    expect(screen.getByTestId("trigger")).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByTestId("item-a"));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("item-a")).toBeNull();
  });

  it("closes on Escape and on outside click", async () => {
    const { user } = setup();
    await user.click(screen.getByTestId("trigger"));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();

    await user.click(screen.getByTestId("trigger"));
    await user.click(screen.getByText("outside"));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("renders asChild items as menuitems with the child's element and arrow-key navigation", async () => {
    const { user } = setup();
    await user.click(screen.getByTestId("trigger"));
    const link = screen.getByTestId("item-link");
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("role", "menuitem");

    screen.getByTestId("item-a").focus();
    await user.keyboard("{ArrowDown}");
    expect(link).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByTestId("item-a")).toHaveFocus();
  });
});
