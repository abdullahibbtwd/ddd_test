import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { EposPaymentStartedDtoOutput } from "@/api/generated/model";
import {
  getInvoiceEposControllerEposPaymentStatusQueryKey,
  useInvoiceEposControllerEposPaymentStatus,
  useInvoiceEposControllerStartEposPayment,
  useMyposTerminalsControllerMyTerminals,
} from "@/api/generated/mypos/mypos";
import { isApiRequestError } from "@/api/mutator";
import { Button } from "@/components/ui/button";
import { translateApiError } from "@/lib/error-message";
import { cn } from "@/lib/utils";

const STATUS_POLL_MS = 3_000;

/** Payment ids that have been PENDING (or just started) in this browser session. */
const pendingSeen = new Set<string>();
/** Success already announced, so reopening a paid invoice does not toast again. */
const announced = new Set<string>();

type PaymentView = {
  id: string;
  status: string;
  amount: string;
  label: string;
};

function asView(row: EposPaymentStartedDtoOutput): PaymentView {
  return { id: row.id, status: row.status, amount: row.amount, label: row.label };
}

/**
 * Carbon Fiscal card payment. `button` sits in the invoice header, `status` under
 * the payments card, `inline` is both (the visit page, which has no invoice route).
 * Only the instance that receives `onPaid` refreshes the invoice after success.
 */
export function EposCardPayment({
  invoiceId,
  mode,
  canStart = true,
  onPaid,
}: {
  invoiceId: string;
  mode: "button" | "status" | "inline";
  canStart?: boolean;
  onPaid?: () => void;
}) {
  const { t } = useTranslation("payments");
  const { t: te } = useTranslation("errors");
  const { t: tc } = useTranslation("common");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [started, setStarted] = useState<PaymentView | null>(null);

  const statusQuery = useInvoiceEposControllerEposPaymentStatus(invoiceId, {
    query: {
      refetchInterval: (query) =>
        query.state.data?.data.payment?.status === "PENDING" ? STATUS_POLL_MS : false,
    },
  });
  const remote = statusQuery.data?.data.payment ?? null;
  const payment: PaymentView | null = remote
    ? { id: remote.id, status: remote.status, amount: remote.amount, label: remote.label }
    : started;

  const terminalsQuery = useMyposTerminalsControllerMyTerminals({
    query: { enabled: open },
  });
  const terminals = terminalsQuery.data?.data.items ?? [];

  const start = useInvoiceEposControllerStartEposPayment();

  useEffect(() => {
    if (!open || terminals.length === 0) return;
    setSelected((current) => current ?? terminals[0]?.id ?? null);
  }, [open, terminals]);

  useEffect(() => {
    if (!payment || !onPaid) return;
    if (payment.status === "PENDING") pendingSeen.add(payment.id);
    if (payment.status !== "SUCCESS" || !pendingSeen.has(payment.id)) return;
    pendingSeen.delete(payment.id);
    if (announced.has(payment.id)) return;
    announced.add(payment.id);
    toast.success(t("epos.success"));
    onPaid();
  }, [payment, onPaid, t]);

  const showButton =
    (mode === "button" || mode === "inline") &&
    canStart &&
    payment?.status !== "PENDING" &&
    payment?.status !== "SUCCESS";
  const showStatus = (mode === "status" || mode === "inline") && payment != null;

  async function confirm() {
    if (!selected) return;
    try {
      const res = await start.mutateAsync({
        id: invoiceId,
        data: { terminalId: selected },
      });
      pendingSeen.add(res.data.id);
      setStarted(asView(res.data));
      setOpen(false);
      await queryClient.invalidateQueries({
        queryKey: getInvoiceEposControllerEposPaymentStatusQueryKey(invoiceId),
      });
    } catch (error) {
      toast.error(isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"));
    }
  }

  if (!showButton && !showStatus) return null;

  const statusText =
    payment?.status === "PENDING"
      ? t("epos.waiting")
      : payment?.status === "SUCCESS"
        ? t("epos.success")
        : t("epos.declined");

  return (
    <div className="space-y-2" data-testid={`epos-payment-root-${mode}`}>
      {showButton ? (
        <Button
          type="button"
          variant={mode === "inline" ? "secondary" : "primary"}
          data-testid="epos-payment-open"
          onClick={() => {
            setSelected(null);
            setOpen(true);
          }}
        >
          {t("epos.button")}
        </Button>
      ) : null}

      {showStatus ? (
        <p
          className={
            payment?.status === "SUCCESS"
              ? "text-sm font-medium text-ok-ink"
              : payment?.status === "PENDING"
                ? "text-sm text-ink-muted"
                : "text-sm font-medium text-bad-ink"
          }
          data-testid="epos-payment-status"
          role="status"
        >
          {statusText}
          {payment ? ` · ${payment.label}` : ""}
        </p>
      ) : null}

      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-ink/30" />
          <DialogPrimitive.Content
            data-testid="epos-payment-dialog"
            className={cn(
              "fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2",
              "rounded-panel border border-border bg-surface p-6 shadow-overlay",
            )}
          >
            <DialogPrimitive.Title className="type-section">{t("epos.title")}</DialogPrimitive.Title>
            <DialogPrimitive.Description className="mt-2 text-sm text-ink-muted">
              {t("epos.description")}
            </DialogPrimitive.Description>
            <div className="mt-4">
              {terminalsQuery.isLoading ? (
                <p className="text-sm text-ink-muted">{t("epos.loadingTerminals")}</p>
              ) : terminals.length === 0 ? (
                <p className="text-sm text-bad-ink" data-testid="epos-no-terminal">
                  {t("epos.noTerminal")}
                </p>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="mb-1 text-sm font-medium">{t("epos.terminal")}</legend>
                  {terminals.map((terminal) => (
                    <label key={terminal.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`epos-terminal-${invoiceId}`}
                        value={terminal.id}
                        checked={selected === terminal.id}
                        data-testid={`epos-terminal-${terminal.tid}`}
                        onChange={() => setSelected(terminal.id)}
                      />
                      <span>
                        {terminal.label} ({terminal.tid})
                        {terminal.online ? "" : ` · ${t("terminals.offline")}`}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <DialogPrimitive.Close asChild>
                <Button type="button" variant="secondary">
                  {tc("actions.cancel")}
                </Button>
              </DialogPrimitive.Close>
              <Button
                type="button"
                data-testid="epos-payment-confirm"
                disabled={!selected || start.isPending || terminals.length === 0}
                onClick={() => void confirm()}
              >
                {t("epos.confirm")}
              </Button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
