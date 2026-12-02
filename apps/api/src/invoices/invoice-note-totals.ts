import { DocumentType } from "@ddcrm/shared";

export type InvoiceNoteTotals = { credit: string; debit: string };

type InvoiceGroupByHost = {
  invoice: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    groupBy: (...args: any[]) => Promise<any>;
  };
};

/**
 * Σ gross of credit / debit notes per referenced invoice id.
 * Works with PrismaService or a transaction client.
 */
export async function noteTotalsByInvoice(
  client: InvoiceGroupByHost,
  invoiceIds: string[],
): Promise<Map<string, InvoiceNoteTotals>> {
  const map = new Map<string, InvoiceNoteTotals>();
  if (invoiceIds.length === 0) return map;

  const groups = (await client.invoice.groupBy({
    by: ["referencesInvoiceId", "documentType"],
    where: {
      referencesInvoiceId: { in: invoiceIds },
      documentType: { in: [DocumentType.CREDIT_NOTE, DocumentType.DEBIT_NOTE] },
    },
    _sum: { grossAmount: true },
  })) as Array<{
    referencesInvoiceId: string | null;
    documentType: string;
    _sum: { grossAmount: { toString(): string } | null };
  }>;

  for (const g of groups) {
    if (!g.referencesInvoiceId) continue;
    const entry = map.get(g.referencesInvoiceId) ?? { credit: "0.00", debit: "0.00" };
    const total = Number(g._sum.grossAmount ?? 0).toFixed(2);
    if (g.documentType === DocumentType.CREDIT_NOTE) entry.credit = total;
    else entry.debit = total;
    map.set(g.referencesInvoiceId, entry);
  }
  return map;
}

export const ZERO_NOTE_TOTALS: InvoiceNoteTotals = { credit: "0.00", debit: "0.00" };
