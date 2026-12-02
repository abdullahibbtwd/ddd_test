import { describe, expect, it } from "vitest";
import { ErrorCode } from "./errors";
import {
  batchLineFromSubscription,
  computeOutstandingV2,
  creditNoteWouldExceed,
} from "./invoice-outstanding";

describe("computeOutstandingV2", () => {
  it("zero payments → full gross", () => {
    expect(
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "0.00",
        creditNotesTotal: "0.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("144.00");
  });

  it("partial payments", () => {
    expect(
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "44.00",
        creditNotesTotal: "0.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("100.00");
  });

  it("full payments → 0", () => {
    expect(
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "144.00",
        creditNotesTotal: "0.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("0.00");
  });

  it("one partial credit", () => {
    expect(
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "0.00",
        creditNotesTotal: "24.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("120.00");
  });

  it("one full credit → 0", () => {
    expect(
      computeOutstandingV2({
        gross: "100.00",
        paymentsTotal: "0.00",
        creditNotesTotal: "100.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("0.00");
  });

  it("mixed credit and debit", () => {
    expect(
      computeOutstandingV2({
        gross: "100.00",
        paymentsTotal: "10.00",
        creditNotesTotal: "20.00",
        debitNotesTotal: "5.00",
      }),
    ).toBe("75.00");
  });

  it("payment + credit equal to gross → 0 (boundary)", () => {
    expect(
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "120.00",
        creditNotesTotal: "24.00",
        debitNotesTotal: "0.00",
      }),
    ).toBe("0.00");
  });

  it("payments + credits > gross throws CREDIT_NOTE_EXCEEDS_ORIGINAL", () => {
    expect(() =>
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "120.00",
        creditNotesTotal: "48.00",
        debitNotesTotal: "0.00",
      }),
    ).toThrow();
    try {
      computeOutstandingV2({
        gross: "144.00",
        paymentsTotal: "120.00",
        creditNotesTotal: "48.00",
        debitNotesTotal: "0.00",
      });
    } catch (e) {
      expect((e as { code: string }).code).toBe(ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL);
    }
  });

  it("over-credit alone throws CREDIT_NOTE_EXCEEDS_ORIGINAL", () => {
    expect(() =>
      computeOutstandingV2({
        gross: "100.00",
        paymentsTotal: "0.00",
        creditNotesTotal: "100.01",
        debitNotesTotal: "0.00",
      }),
    ).toThrow();
    try {
      computeOutstandingV2({
        gross: "100.00",
        paymentsTotal: "0.00",
        creditNotesTotal: "100.01",
        debitNotesTotal: "0.00",
      });
    } catch (e) {
      expect((e as { code: string }).code).toBe(ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL);
    }
  });
});

describe("creditNoteWouldExceed", () => {
  it("false when within gross-only cap (no payments)", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "144.00",
        existingCreditNotes: "24.00",
        newCreditGross: "24.00",
        paymentsTotal: "0.00",
      }),
    ).toBe(false);
  });

  it("true when credits alone would exceed gross", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "144.00",
        existingCreditNotes: "48.00",
        newCreditGross: "200.00",
        paymentsTotal: "0.00",
      }),
    ).toBe(true);
  });

  it("false when exact full credit and no payments", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "100.00",
        existingCreditNotes: "0.00",
        newCreditGross: "100.00",
        paymentsTotal: "0.00",
      }),
    ).toBe(false);
  });

  it("boundary: 144 gross, 120 paid, credit 24 exactly → false", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "144.00",
        existingCreditNotes: "0.00",
        newCreditGross: "24.00",
        paymentsTotal: "120.00",
      }),
    ).toBe(false);
  });

  it("boundary: 144 gross, 120 paid, prior credit 24, another 24 → true", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "144.00",
        existingCreditNotes: "24.00",
        newCreditGross: "24.00",
        paymentsTotal: "120.00",
      }),
    ).toBe(true);
  });

  it("defaults paymentsTotal to 0 when omitted", () => {
    expect(
      creditNoteWouldExceed({
        originalGross: "100.00",
        existingCreditNotes: "0.00",
        newCreditGross: "100.00",
      }),
    ).toBe(false);
  });
});

describe("batchLineFromSubscription", () => {
  it("90.00 incl. VAT @ 20% → net 75.00, vat 15.00", () => {
    const line = batchLineFromSubscription({
      rate: "90.00",
      rateIncludesVat: true,
      vatRate: "20.00",
    });
    expect(line.unitPrice).toBe("75.00");
    expect(line.lineTotal).toBe("75.00");
    expect(line.vatAmount).toBe("15.00");
    expect(line.vatRate).toBe("20.00");
  });

  it("100.00 incl. VAT @ 20% → net 83.33, vat 16.67", () => {
    const line = batchLineFromSubscription({
      rate: "100.00",
      rateIncludesVat: true,
      vatRate: "20.00",
    });
    expect(line.unitPrice).toBe("83.33");
    expect(line.vatAmount).toBe("16.67");
  });

  it("90.00 incl. VAT @ 9% → net 82.57, vat 7.43", () => {
    const line = batchLineFromSubscription({
      rate: "90.00",
      rateIncludesVat: true,
      vatRate: "9.00",
    });
    // 90 / 1.09 = 82.5688… → HALF_UP → 82.57; VAT = 90 − 82.57 = 7.43
    expect(line.unitPrice).toBe("82.57");
    expect(line.vatAmount).toBe("7.43");
  });

  it("90.00 excl. VAT @ 20% → unit 90, vat 18, total net 90", () => {
    const line = batchLineFromSubscription({
      rate: "90.00",
      rateIncludesVat: false,
      vatRate: "20.00",
    });
    expect(line.unitPrice).toBe("90.00");
    expect(line.lineTotal).toBe("90.00");
    expect(line.vatAmount).toBe("18.00");
  });

  it("100.00 excl. VAT @ 20%", () => {
    const line = batchLineFromSubscription({
      rate: "100.00",
      rateIncludesVat: false,
      vatRate: "20.00",
    });
    expect(line.unitPrice).toBe("100.00");
    expect(line.vatAmount).toBe("20.00");
  });

  it("90.00 excl. VAT @ 9%", () => {
    const line = batchLineFromSubscription({
      rate: "90.00",
      rateIncludesVat: false,
      vatRate: "9.00",
    });
    expect(line.unitPrice).toBe("90.00");
    expect(line.vatAmount).toBe("8.10");
  });
});
