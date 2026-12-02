import { describe, expect, it } from "vitest";
import { clientOutstanding } from "./client-outstanding";

describe("clientOutstanding", () => {
  it("sums unpaid invoices and a separate debit note", () => {
    const total = clientOutstanding({
      invoices: [
        {
          gross: "100.00",
          paymentsTotal: "0.00",
          creditNotesTotal: "0.00",
        },
        {
          gross: "50.00",
          paymentsTotal: "50.00",
          creditNotesTotal: "0.00",
        },
        {
          gross: "80.00",
          paymentsTotal: "20.00",
          creditNotesTotal: "10.00",
        },
      ],
      debitNotes: [{ gross: "6.00" }],
    });
    // 100 + 0 + (80-20-10) + 6 = 100 + 50 + 6 = 156
    expect(total).toBe("156.00");
  });

  it("does not fold debit notes into invoice rows (no double-count)", () => {
    const total = clientOutstanding({
      invoices: [
        {
          gross: "100.00",
          paymentsTotal: "0.00",
          creditNotesTotal: "0.00",
        },
      ],
      debitNotes: [{ gross: "6.00" }],
    });
    expect(total).toBe("106.00");
  });

  it("returns 0.00 when empty", () => {
    expect(clientOutstanding({ invoices: [], debitNotes: [] })).toBe("0.00");
  });
});
