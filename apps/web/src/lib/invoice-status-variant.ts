import type { InvoiceDisplayStatus } from "@ddcrm/shared";
import type { StatusVariant } from "@/components/status-badge";

/**
 * One colour language for invoices everywhere (list + detail):
 * paid = solid dark green, issued = blue, partially paid = amber,
 * cancelled = red, draft = grey.
 */
export function invoiceStatusVariant(display: InvoiceDisplayStatus): StatusVariant {
  if (display === "PAID") return "paid";
  if (display === "ISSUED") return "info";
  if (display === "CANCELLED") return "bad";
  if (display === "PARTIALLY_PAID" || display === "CANCELLED_BY_CREDIT_NOTE")
    return "warn";
  return "neutral";
}
