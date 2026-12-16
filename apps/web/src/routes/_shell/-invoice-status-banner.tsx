import type { InvoiceDisplayStatus } from "@ddcrm/shared";
import { CheckCircle2, Clock, CircleDollarSign } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Full-width status strip at the top of an issued invoice, so the state is
 * readable from across the room: PAID = solid dark green, partially paid = amber,
 * issued / awaiting payment = blue.
 */
export function InvoiceStatusBanner({
  display,
  outstanding,
  paidTotal,
  lastPaymentDate,
  dueDate,
}: {
  display: InvoiceDisplayStatus;
  /** "123.45" */
  outstanding: string;
  /** Sum of recorded payments, "123.45". */
  paidTotal: string;
  lastPaymentDate: string | null;
  dueDate: string | null | undefined;
}) {
  const { t } = useTranslation("invoices");
  if (display !== "PAID" && display !== "PARTIALLY_PAID" && display !== "ISSUED")
    return null;

  const paidAmount = formatMoney(Number(paidTotal));
  const remaining = formatMoney(Number(outstanding));
  const hasPayments = Number(paidTotal) > 0;

  const detail =
    display === "PAID"
      ? hasPayments
        ? lastPaymentDate
          ? t("statusBanner.PAID.detail", {
              amount: paidAmount,
              date: formatIsoDate(lastPaymentDate),
            })
          : t("statusBanner.PAID.detailNoDate", { amount: paidAmount })
        : t("statusBanner.PAID.detailSettled")
      : display === "PARTIALLY_PAID"
        ? t("statusBanner.PARTIALLY_PAID.detail", { paid: paidAmount, amount: remaining })
        : dueDate
          ? t("statusBanner.ISSUED.detailDue", {
              amount: remaining,
              date: formatIsoDate(dueDate),
            })
          : t("statusBanner.ISSUED.detail", { amount: remaining });

  const Icon =
    display === "PAID" ? CheckCircle2 : display === "ISSUED" ? Clock : CircleDollarSign;

  return (
    <div
      role="status"
      data-testid="invoice-status-banner"
      data-status={display}
      className={cn(
        "mb-5 flex items-center gap-4 rounded-xl px-5 py-4",
        display === "PAID" && "bg-paid-bg text-paid-ink shadow-card",
        display === "PARTIALLY_PAID" &&
          "border border-warn-ink/25 border-l-4 border-l-warn-ink bg-warn-bg text-warn-ink",
        display === "ISSUED" &&
          "border border-info-ink/20 border-l-4 border-l-info-ink bg-info-bg text-info-ink",
      )}
    >
      <Icon
        className={cn("size-9 shrink-0", display === "PAID" ? "text-paid-ink" : "")}
        strokeWidth={display === "PAID" ? 2.25 : 1.75}
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="text-lg leading-tight font-semibold">
          {t(`statusBanner.${display}.title`)}
        </p>
        <p
          className={cn(
            "text-sm",
            display === "PAID" ? "text-paid-ink/85" : "opacity-90",
          )}
        >
          {detail}
        </p>
      </div>
    </div>
  );
}
