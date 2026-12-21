import { isProvisionalInvoiceNumber } from "@ddcrm/shared";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { apiFetch, isApiRequestError } from "@/api/mutator";
import { useAbility } from "@/auth/ability";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { translateApiError } from "@/lib/error-message";
import { useQueueErrorText } from "./sync-status";
import type { QueueItemFor } from "./queue-types";

/**
 * An invoice created offline. Until sync it carries `DRAFT-<uuid>` and print /
 * e-mail stay disabled; the server assigns the real number on sync.
 */
export function ProvisionalInvoiceActions({
  item,
}: {
  item: QueueItemFor<"draft_invoice">;
}) {
  const { t } = useTranslation("offline");
  const { t: te } = useTranslation("errors");
  const ability = useAbility();
  const errorText = useQueueErrorText();
  const [emailing, setEmailing] = useState(false);

  const number = item.result?.number ?? item.payload.provisionalNumber;
  const invoiceId = item.status === "synced" ? item.result?.id : undefined;
  const blocked = !invoiceId || isProvisionalInvoiceNumber(number);
  const canEmail = ability.can("sendEmail", "Invoice");

  async function sendEmail() {
    if (!invoiceId) return;
    setEmailing(true);
    try {
      await apiFetch(`/api/invoices/${invoiceId}/email`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      toast.success(t("invoice.emailQueued"));
    } catch (error) {
      toast.error(
        isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"),
      );
    } finally {
      setEmailing(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="provisional-invoice">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-ink">
          {t("invoice.number")}{" "}
          <span
            className="font-mono text-xs break-all"
            data-testid="provisional-invoice-number"
          >
            {number}
          </span>
        </span>
        <StatusBadge variant={blocked ? "warn" : "ok"}>
          {blocked ? t("invoice.draft") : t("invoice.issued")}
        </StatusBadge>
      </div>
      {item.error ? (
        <p role="alert" className="text-xs text-bad-ink">
          {errorText(item.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={blocked}
          data-testid="provisional-invoice-pdf"
          onClick={() =>
            window.open(
              `/api/invoices/${invoiceId}/pdf?copy=0`,
              "_blank",
              "noopener,noreferrer",
            )
          }
        >
          {t("invoice.print")}
        </Button>
        {canEmail ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={blocked || emailing}
            data-testid="provisional-invoice-email"
            onClick={() => void sendEmail()}
          >
            {t("invoice.email")}
          </Button>
        ) : null}
      </div>
      {blocked ? (
        <p className="text-xs text-ink-muted">{t("invoice.blockedHint")}</p>
      ) : null}
    </div>
  );
}
