import { computeOutstandingV2 } from "./invoice-outstanding";
import { addMoney, roundHalfUp } from "./money";

export type ClientOutstandingInvoice = {
  gross: string;
  paymentsTotal: string;
  creditNotesTotal: string;
};

export type ClientOutstandingDebitNote = {
  gross: string;
};

/**
 * Client-level outstanding (D7):
 *   Σ invoices (gross − payments − credits) + Σ debit notes' gross
 *
 * Debit notes are their own outstanding items, not adjustments folded into
 * the original invoice. Invoice-level detail still uses computeOutstandingV2
 * (which may include debit totals for the family view); this aggregator
 * always treats invoice rows with debitNotesTotal = 0 and adds debit notes
 * separately so list/report totals do not double-count.
 */
export function clientOutstanding(input: {
  invoices: ClientOutstandingInvoice[];
  debitNotes: ClientOutstandingDebitNote[];
}): string {
  let total = "0.00";
  for (const inv of input.invoices) {
    total = addMoney(
      total,
      computeOutstandingV2({
        gross: inv.gross,
        paymentsTotal: inv.paymentsTotal,
        creditNotesTotal: inv.creditNotesTotal,
        debitNotesTotal: "0.00",
      }),
    );
  }
  for (const note of input.debitNotes) {
    total = addMoney(total, roundHalfUp(note.gross, 2));
  }
  return total;
}
