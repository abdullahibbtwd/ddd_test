import { describe, expect, it } from "vitest";
import { SubscriptionFrequency } from "./subscription-frequency";
import { isDueMonth } from "./is-due-month";

describe("isDueMonth", () => {
  it("MONTHLY: every month from start is due", () => {
    const start = "2026-07-15";
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.MONTHLY,
        asOfMonth: "2026-07",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.MONTHLY,
        asOfMonth: "2026-08",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.MONTHLY,
        asOfMonth: "2026-11",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.MONTHLY,
        asOfMonth: "2026-06",
      }),
    ).toBe(false);
  });

  it("EVERY_2_MONTHS: due on start, +2, +4…; skip odd offsets", () => {
    const start = "2026-07-01";
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.EVERY_2_MONTHS,
        asOfMonth: "2026-07",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.EVERY_2_MONTHS,
        asOfMonth: "2026-08",
      }),
    ).toBe(false);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.EVERY_2_MONTHS,
        asOfMonth: "2026-09",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.EVERY_2_MONTHS,
        asOfMonth: "2026-11",
      }),
    ).toBe(true);
  });

  it("QUARTERLY: due on start, +3, +6…; 2026-07 start → Nov not due, Oct is", () => {
    const start = "2026-07-01";
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-07",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-08",
      }),
    ).toBe(false);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-10",
      }),
    ).toBe(true);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-11",
      }),
    ).toBe(false);
    expect(
      isDueMonth({
        startDate: start,
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2027-01",
      }),
    ).toBe(true);
  });

  it("ON_DEMAND: never due", () => {
    expect(
      isDueMonth({
        startDate: "2026-01-01",
        frequency: SubscriptionFrequency.ON_DEMAND,
        asOfMonth: "2026-01",
      }),
    ).toBe(false);
    expect(
      isDueMonth({
        startDate: "2026-01-01",
        frequency: SubscriptionFrequency.ON_DEMAND,
        asOfMonth: "2026-12",
      }),
    ).toBe(false);
  });

  it("respects endDate boundary", () => {
    expect(
      isDueMonth({
        startDate: "2026-01-01",
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-07",
        endDate: "2026-06-30",
      }),
    ).toBe(false);
    expect(
      isDueMonth({
        startDate: "2026-01-01",
        frequency: SubscriptionFrequency.QUARTERLY,
        asOfMonth: "2026-04",
        endDate: "2026-06-30",
      }),
    ).toBe(true);
  });
});
