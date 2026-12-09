import { describe, expect, it } from "vitest";
import {
  InvoiceStatus,
  assertInvoiceStatusTransition,
  canTransitionInvoiceStatus,
  computeInvoiceDisplayStatus,
} from "./invoice-status";

describe("invoice status transitions", () => {
  it("allows DRAFT → ISSUED", () => {
    expect(
      canTransitionInvoiceStatus(InvoiceStatus.DRAFT, InvoiceStatus.ISSUED),
    ).toBe(true);
    expect(() =>
      assertInvoiceStatusTransition(InvoiceStatus.DRAFT, InvoiceStatus.ISSUED),
    ).not.toThrow();
  });

  it("allows ISSUED → CANCELLED_BY_CREDIT_NOTE only with credit note in same tx", () => {
    expect(
      canTransitionInvoiceStatus(
        InvoiceStatus.ISSUED,
        InvoiceStatus.CANCELLED_BY_CREDIT_NOTE,
      ),
    ).toBe(false);
    expect(
      canTransitionInvoiceStatus(
        InvoiceStatus.ISSUED,
        InvoiceStatus.CANCELLED_BY_CREDIT_NOTE,
        { hasCreditNoteInSameTx: true },
      ),
    ).toBe(true);
  });

  it("allows DRAFT/ISSUED → CANCELLED only with cancel reason", () => {
    expect(
      canTransitionInvoiceStatus(InvoiceStatus.ISSUED, InvoiceStatus.CANCELLED),
    ).toBe(false);
    expect(
      canTransitionInvoiceStatus(InvoiceStatus.ISSUED, InvoiceStatus.CANCELLED, {
        hasCancelReason: true,
      }),
    ).toBe(true);
    expect(
      canTransitionInvoiceStatus(InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED, {
        hasCancelReason: true,
      }),
    ).toBe(true);
  });

  it("rejects all other transitions", () => {
    const cases: Array<[InvoiceStatus, InvoiceStatus]> = [
      [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED_BY_CREDIT_NOTE],
      [InvoiceStatus.ISSUED, InvoiceStatus.DRAFT],
      [InvoiceStatus.CANCELLED, InvoiceStatus.ISSUED],
      [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT],
      [InvoiceStatus.CANCELLED_BY_CREDIT_NOTE, InvoiceStatus.ISSUED],
      [InvoiceStatus.CANCELLED_BY_CREDIT_NOTE, InvoiceStatus.DRAFT],
      [InvoiceStatus.ISSUED, InvoiceStatus.ISSUED],
      [InvoiceStatus.DRAFT, InvoiceStatus.DRAFT],
    ];
    for (const [from, to] of cases) {
      expect(canTransitionInvoiceStatus(from, to)).toBe(false);
      expect(() => assertInvoiceStatusTransition(from, to)).toThrow(
        /Invalid invoice status transition/,
      );
    }
  });
});

describe("computeInvoiceDisplayStatus (M8)", () => {
  it("returns PAID when outstanding is 0", () => {
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.ISSUED,
        grossAmount: "120.00",
        outstanding: "0.00",
      }),
    ).toBe("PAID");
  });

  it("returns PARTIALLY_PAID when 0 < outstanding < gross", () => {
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.ISSUED,
        grossAmount: "120.00",
        outstanding: "50.00",
      }),
    ).toBe("PARTIALLY_PAID");
  });

  it("returns ISSUED when outstanding equals gross", () => {
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.ISSUED,
        grossAmount: "120.00",
        outstanding: "120.00",
      }),
    ).toBe("ISSUED");
  });

  it("preserves DRAFT, CANCELLED, and CANCELLED_BY_CREDIT_NOTE statuses", () => {
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.DRAFT,
        grossAmount: "120.00",
      }),
    ).toBe("DRAFT");
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.CANCELLED,
        grossAmount: "120.00",
      }),
    ).toBe("CANCELLED");
    expect(
      computeInvoiceDisplayStatus({
        status: InvoiceStatus.CANCELLED_BY_CREDIT_NOTE,
        grossAmount: "120.00",
        outstanding: "0.00",
      }),
    ).toBe("CANCELLED_BY_CREDIT_NOTE");
  });
});
