import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { DateInput } from "@/components/ui/date-input";

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <DateInput aria-label="Date" value={value} onChange={setValue} />
      <output data-testid="iso">{value}</output>
    </div>
  );
}

describe("DateInput", () => {
  it("accepts typed dd/mm/yyyy and emits ISO", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const input = screen.getByLabelText("Date");
    await user.type(input, "21122000");
    expect(input).toHaveValue("21/12/2000");
    expect(screen.getByTestId("iso")).toHaveTextContent("2000-12-21");
  });

  it("shows ISO value as dd/mm/yyyy", () => {
    render(<Harness initial="2026-01-15" />);
    expect(screen.getByLabelText("Date")).toHaveValue("15/01/2026");
  });

  it("clears on empty blur", async () => {
    const user = userEvent.setup();
    render(<Harness initial="2026-01-15" />);
    const input = screen.getByLabelText("Date");
    await user.clear(input);
    await user.tab();
    expect(screen.getByTestId("iso")).toHaveTextContent("");
  });
});
