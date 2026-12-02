import { ErrorCode } from "./errors";
import {
  addMoney,
  compareMoney,
  computeVatAmount,
  roundHalfUp,
  subtractMoney,
} from "./money";

export type ComputeOutstandingV2Input = {
  gross: string;
  paymentsTotal: string;
  creditNotesTotal: string;
  debitNotesTotal: string;
};

/**
 * Single outstanding calculation for invoice detail and outstanding reports:
 *   gross − payments − credit_notes + debit_notes
 *
 * Throws CREDIT_NOTE_EXCEEDS_ORIGINAL when payments + credits would exceed
 * gross + debits (i.e. outstanding would go negative). Defensive — the DB
 * trigger + API pre-check are the primary guards on insert.
 */
export function computeOutstandingV2(input: ComputeOutstandingV2Input): string {
  const gross = roundHalfUp(input.gross, 2);
  const payments = roundHalfUp(input.paymentsTotal, 2);
  const credits = roundHalfUp(input.creditNotesTotal, 2);
  const debits = roundHalfUp(input.debitNotesTotal, 2);

  // Invariant: payments + credits ≤ gross + debits (no negative outstanding).
  if (compareMoney(addMoney(payments, credits), addMoney(gross, debits)) > 0) {
    const err = new Error("Payments + credit notes exceed gross (+ debits)");
    (err as Error & { code: string }).code = ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL;
    throw err;
  }

  return addMoney(subtractMoney(subtractMoney(gross, payments), credits), debits);
}

export type CreditNoteWouldExceedInput = {
  originalGross: string;
  existingCreditNotes: string;
  newCreditGross: string;
  /** Σ payments on the original invoice (default "0.00"). */
  paymentsTotal?: string;
};

/**
 * True when the new credit would violate:
 *   Σ payments + Σ credit notes ≤ original gross
 *
 * Equivalently: new credit > current outstanding when there are no debit notes
 * (outstanding = gross − payments − prior credits). Debit notes do not raise
 * the credit ceiling under this rule.
 */
export function creditNoteWouldExceed(input: CreditNoteWouldExceedInput): boolean {
  const original = roundHalfUp(input.originalGross, 2);
  const existing = roundHalfUp(input.existingCreditNotes, 2);
  const next = roundHalfUp(input.newCreditGross, 2);
  const payments = roundHalfUp(input.paymentsTotal ?? "0.00", 2);
  return compareMoney(addMoney(addMoney(payments, existing), next), original) > 0;
}

/**
 * NET from VAT-inclusive gross: roundHalfUp(gross / (1 + vatRate/100), 2).
 * Fixed-point: net_cents = roundHalfUp(gross_cents × 10000 / (10000 + vat_cents)).
 */
function netFromInclusiveGross(gross: string, vatRate: string): string {
  const g = roundHalfUp(gross, 2);
  const r = roundHalfUp(vatRate, 2);
  const grossCents = BigInt(g.replace(".", ""));
  const vatCents = BigInt(r.replace(".", ""));
  const divisor = 10_000n + vatCents; // 100.00 + vatRate at 2 dp
  const product = grossCents * 10_000n;
  const quot = product / divisor;
  const rem = product % divisor;
  let cents = quot;
  if (rem * 2n >= divisor) {
    cents += 1n;
  }
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, "0");
  return `${whole}.${frac}`;
}

/**
 * Batch auto-line from a subscription rate.
 *
 * rateIncludesVat = true  → unitPrice = NET = roundHalfUp(rate / (1 + vat/100));
 *                           VAT = gross − net; lineTotal = net; invoice gross = rate.
 * rateIncludesVat = false → unitPrice = rate (net); VAT added on top.
 */
export function batchLineFromSubscription(input: {
  rate: string;
  rateIncludesVat: boolean;
  vatRate: string;
}): {
  unitPrice: string;
  vatRate: string;
  lineTotal: string;
  vatAmount: string;
} {
  const rate = roundHalfUp(input.rate, 2);
  const vatRate = roundHalfUp(input.vatRate, 2);

  if (input.rateIncludesVat) {
    const unitPrice = netFromInclusiveGross(rate, vatRate);
    const lineTotal = unitPrice;
    const vatAmount = subtractMoney(rate, unitPrice);
    return { unitPrice, vatRate, lineTotal, vatAmount };
  }

  const unitPrice = rate;
  const lineTotal = rate;
  const vatAmount = computeVatAmount(lineTotal, vatRate);
  return { unitPrice, vatRate, lineTotal, vatAmount };
}
