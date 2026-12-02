import { describe, expect, it } from "vitest";
import { normalizePointsInput, parsePointsInput } from "../points-input";

describe("points input (D15)", () => {
  it('typing "5" after a default "0" yields 5, not "05"', () => {
    expect(normalizePointsInput("05")).toBe("5");
    expect(parsePointsInput("05")).toBe(5);
  });

  it("keeps a lone 0 and allows clearing the field", () => {
    expect(normalizePointsInput("0")).toBe("0");
    expect(parsePointsInput("0")).toBe(0);
    expect(normalizePointsInput("")).toBe("");
    expect(parsePointsInput("")).toBeNull();
  });

  it("collapses repeated zeros and strips non-digits", () => {
    expect(normalizePointsInput("000")).toBe("0");
    expect(normalizePointsInput("1a2")).toBe("12");
    expect(normalizePointsInput("-3")).toBe("3");
    expect(parsePointsInput("0012")).toBe(12);
  });
});
