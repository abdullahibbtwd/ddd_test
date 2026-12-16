import { useQueryClient } from "@tanstack/react-query";
import { Copy, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { PaymentLinkResultDtoOutput } from "@/api/generated/model";
import {
  getInvoicePaymentLinkControllerPaymentLinkStatusQueryKey,
  useInvoicePaymentLinkControllerCreatePaymentLink,
  useInvoicePaymentLinkControllerPaymentLinkStatus,
} from "@/api/generated/mypos/mypos";
import { isApiRequestError } from "@/api/mutator";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateApiError } from "@/lib/error-message";
import { formatMoney } from "@/lib/format";

/** How often the invoice page re-checks whether the myPOS webhook has arrived. */
const STATUS_POLL_MS = 5_000;

/**
 * Confirmation dialog (controlled). On confirm the API generates (or returns the
 * existing) customer pay-page link; the result is handed to the page via `onCreated`
 * and shown by `InvoicePaymentLinkPanel`.
 */
export function InvoicePaymentLinkDialog({
  open,
  onOpenChange,
  invoiceId,
  outstanding,
  clientEmail,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invoiceId: string;
  /** Outstanding balance, "123.45". */
  outstanding: string;
  clientEmail: string | null | undefined;
  onCreated: (result: PaymentLinkResultDtoOutput) => void;
}) {
  const { t } = useTranslation("payments");
  const { t: te } = useTranslation("errors");
  const queryClient = useQueryClient();
  const mutation = useInvoicePaymentLinkControllerCreatePaymentLink();

  async function confirm() {
    try {
      const res = await mutation.mutateAsync({ id: invoiceId });
      onOpenChange(false);
      onCreated(res.data);
      await queryClient.invalidateQueries({
        queryKey: getInvoicePaymentLinkControllerPaymentLinkStatusQueryKey(invoiceId),
      });
      toast.success(t("paymentLink.created"));
    } catch (error) {
      onOpenChange(false);
      toast.error(
        isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"),
      );
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("paymentLink.title")}
      description={t("paymentLink.description")}
      confirmLabel={t("paymentLink.confirm")}
      loading={mutation.isPending}
      onConfirm={() => void confirm()}
    >
      <dl className="space-y-1 text-sm" data-testid="payment-link-confirm-details">
        <div className="flex justify-between gap-4">
          <dt className="text-ink-muted">{t("paymentLink.amount")}</dt>
          <dd className="num font-medium" data-testid="payment-link-amount">
            {formatMoney(Number(outstanding))}
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-ink-muted">{t("paymentLink.clientEmail")}</dt>
          <dd data-testid="payment-link-client-email">
            {clientEmail || t("paymentLink.noEmail")}
          </dd>
        </div>
      </dl>
    </ConfirmDialog>
  );
}

/** Stand-alone ghost button + dialog (used where no action menu is available). */
export function InvoicePaymentLinkButton(
  props: Omit<ComponentProps<typeof InvoicePaymentLinkDialog>, "open" | "onOpenChange">,
) {
  const { t } = useTranslation("payments");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        data-testid="invoice-payment-link-open"
        onClick={() => setOpen(true)}
      >
        {t("paymentLink.open")}
      </Button>
      <InvoicePaymentLinkDialog {...props} open={open} onOpenChange={setOpen} />
    </>
  );
}

/**
 * Shows the customer pay-page link (copy / open) and the payment status. The link
 * exists as soon as it was generated or e-mailed. Polls while the invoice is
 * unpaid so a payment made on the pay page shows up here; when it is confirmed
 * it tells the user and refreshes the invoice (`onPaid`).
 */
export function InvoicePaymentLinkPanel({
  invoiceId,
  result,
  onPaid,
}: {
  invoiceId: string;
  /** Present only in the session that just generated the link. */
  result: PaymentLinkResultDtoOutput | null;
  onPaid: () => void;
}) {
  const { t } = useTranslation("payments");
  const statusQuery = useInvoicePaymentLinkControllerPaymentLinkStatus(invoiceId, {
    query: {
      refetchInterval: (query) => {
        const data = query.state.data?.data;
        return data?.payUrl && !data.lastLink?.paid ? STATUS_POLL_MS : false;
      },
    },
  });
  const status = statusQuery.data?.data;
  const last = status?.lastLink ?? null;
  const payUrl = status?.payUrl ?? result?.payUrl ?? null;

  // Announce the unpaid → paid transition exactly once.
  const sawUnpaid = useRef(false);
  useEffect(() => {
    if (!status) return;
    if (!last?.paid) {
      sawUnpaid.current = true;
      return;
    }
    if (sawUnpaid.current) {
      sawUnpaid.current = false;
      toast.success(t("paymentLink.paidToast"));
      onPaid();
    }
  }, [status, last?.paid, onPaid, t]);

  if (!payUrl && !last) return null;

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t("paymentLink.copied"));
    } catch {
      toast.error(t("paymentLink.copyFailed"));
    }
  }

  return (
    <div className="space-y-2" data-testid="invoice-payment-link-panel">
      {last?.paid ? (
        <p className="text-sm font-medium text-ok-ink" data-testid="payment-link-paid">
          {t("paymentLink.paid", { amount: formatMoney(Number(last.amount)) })}
        </p>
      ) : (
        <>
          {last ? (
            <p className="text-sm text-ink-muted" data-testid="payment-link-pending">
              {t("paymentLink.pending", { amount: formatMoney(Number(last.amount)) })}
            </p>
          ) : null}
          {payUrl ? (
            <div className="space-y-1.5">
              <label
                className="text-xs font-semibold tracking-wide text-ink-muted uppercase"
                htmlFor="payment-link-url"
              >
                {t("paymentLink.urlLabel")}
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="payment-link-url"
                  readOnly
                  value={payUrl}
                  className="num min-w-0 flex-1 basis-64"
                  data-testid="payment-link-url"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="payment-link-copy"
                  onClick={() => void copy(payUrl)}
                >
                  <Copy aria-hidden="true" />
                  {t("paymentLink.copy")}
                </Button>
                <Button asChild variant="ghost">
                  <a
                    href={payUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="payment-link-open-page"
                  >
                    <ExternalLink aria-hidden="true" />
                    {t("paymentLink.openPage")}
                  </a>
                </Button>
              </div>
              <p className="text-xs text-ink-muted">{t("paymentLink.urlHint")}</p>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
