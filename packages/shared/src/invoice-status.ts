import { z } from "zod";

export const InvoiceStatus = {
  DRAFT: "DRAFT",
  ISSUED: "ISSUED",
  CANCELLED: "CANCELLED",
  CANCELLED_BY_CREDIT_NOTE: "CANCELLED_BY_CREDIT_NOTE",
} as const;

export const InvoiceStatusSchema = z.enum([
  InvoiceStatus.DRAFT,
  InvoiceStatus.ISSUED,
  InvoiceStatus.CANCELLED,
  InvoiceStatus.CANCELLED_BY_CREDIT_NOTE,
]);

export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export type InvoiceDisplayStatus =
  | "DRAFT"
  | "ISSUED"
  | "PAID"
  | "PARTIALLY_PAID"
  | "CANCELLED"
  | "CANCELLED_BY_CREDIT_NOTE";

function moneyToCents(value: string | number): number {
  const str = typeof value === "number" ? value.toFixed(2) : value.trim();
  const [whole = "0", frac = ""] = str.split(".");
  const sign = whole.startsWith("-") ? -1 : 1;
  const digits = whole.replace("-", "");
  return sign * (Number(digits) * 100 + Number((frac + "00").slice(0, 2)));
}

/**
 * Derive the display status for an invoice row (M8):
 * - Non-ISSUED rows keep their DB status (DRAFT, CANCELLED, CANCELLED_BY_CREDIT_NOTE).
 * - ISSUED rows with outstanding <= 0 → PAID ("Платена")
 * - ISSUED rows with 0 < outstanding < gross → PARTIALLY_PAID ("Частично платена")
 * - ISSUED rows with outstanding >= gross (or missing outstanding) → ISSUED ("Издадена")
 */
export function computeInvoiceDisplayStatus(input: {
  status: string;
  grossAmount: string | number;
  outstanding?: string | number | null;
}): InvoiceDisplayStatus {
  if (input.status !== InvoiceStatus.ISSUED) {
    return input.status as InvoiceDisplayStatus;
  }
  if (input.outstanding == null || input.outstanding === "") {
    return "ISSUED";
  }
  const outstanding = moneyToCents(input.outstanding);
  const gross = moneyToCents(input.grossAmount);
  if (outstanding <= 0) return "PAID";
  if (outstanding < gross) return "PARTIALLY_PAID";
  return "ISSUED";
}

export const DocumentType = {
  INVOICE: "INVOICE",
  CREDIT_NOTE: "CREDIT_NOTE",
  DEBIT_NOTE: "DEBIT_NOTE",
} as const;

export const DocumentTypeSchema = z.enum([
  DocumentType.INVOICE,
  DocumentType.CREDIT_NOTE,
  DocumentType.DEBIT_NOTE,
]);

export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export type InvoiceStatusTransitionOpts = {
  /** True when a CREDIT_NOTE row referencing the invoice exists in the same tx. */
  hasCreditNoteInSameTx?: boolean;
  /** True when a valid cancellation reason (>= 3 chars) is provided. */
  hasCancelReason?: boolean;
};

/**
 * Shared model of allowed invoice status transitions.
 * The DB trigger remains the real guard; this mirrors it for unit tests / API pre-checks.
 *
 * Allowed:
 * - DRAFT → ISSUED
 * - DRAFT | ISSUED → CANCELLED when hasCancelReason
 * - ISSUED → CANCELLED_BY_CREDIT_NOTE only when hasCreditNoteInSameTx
 * Everything else is rejected.
 */
export function canTransitionInvoiceStatus(
  from: InvoiceStatus,
  to: InvoiceStatus,
  opts: InvoiceStatusTransitionOpts = {},
): boolean {
  if (from === to) return false;
  if (from === InvoiceStatus.DRAFT && to === InvoiceStatus.ISSUED) return true;
  if (
    (from === InvoiceStatus.DRAFT || from === InvoiceStatus.ISSUED) &&
    to === InvoiceStatus.CANCELLED &&
    opts.hasCancelReason === true
  ) {
    return true;
  }
  if (
    from === InvoiceStatus.ISSUED &&
    to === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE &&
    opts.hasCreditNoteInSameTx === true
  ) {
    return true;
  }
  return false;
}

export function assertInvoiceStatusTransition(
  from: InvoiceStatus,
  to: InvoiceStatus,
  opts: InvoiceStatusTransitionOpts = {},
): void {
  if (!canTransitionInvoiceStatus(from, to, opts)) {
    throw new Error(`Invalid invoice status transition: ${from} → ${to}`);
  }
}
