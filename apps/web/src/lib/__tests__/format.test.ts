import { describe, expect, it } from "vitest";
import {
  formatIsoDate,
  formatMoney,
  isoToInputDate,
  maskInputDate,
  parseInputDate,
} from "../format";

describe("formatMoney", () => {
  it("formats EUR with bg-BG grouping", () => {
    const formatted = formatMoney(1250.5);
    expect(formatted).toMatch(/1.?250/);
    expect(formatted).toMatch(/50/);
    expect(formatted).toMatch(/€|EUR/);
  });
});

describe("formatIsoDate", () => {
  it("formats YYYY-MM-DD as dd.mm.yyyy", () => {
    expect(formatIsoDate("2026-01-15")).toBe("15.01.2026");
    expect(formatIsoDate("2027-12-01")).toBe("01.12.2027");
  });
});

describe("date input helpers", () => {
  it("formats ISO to dd/mm/yyyy", () => {
    expect(isoToInputDate("2000-12-21")).toBe("21/12/2000");
    expect(isoToInputDate("")).toBe("");
  });

  it("parses slash and dot dates", () => {
    expect(parseInputDate("21/12/2000")).toBe("2000-12-21");
    expect(parseInputDate("21.12.2000")).toBe("2000-12-21");
    expect(parseInputDate("1/2/26")).toBe("2026-02-01");
    expect(parseInputDate("31/02/2026")).toBeNull();
    expect(parseInputDate("")).toBeNull();
  });

  it("masks digits while typing", () => {
    expect(maskInputDate("21")).toBe("21");
    expect(maskInputDate("2112")).toBe("21/12");
    expect(maskInputDate("21122000")).toBe("21/12/2000");
  });
});
