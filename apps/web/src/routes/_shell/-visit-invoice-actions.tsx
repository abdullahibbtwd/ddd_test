import {
  buildLineAmounts,
  provisionalInvoiceNumber,
  type VisitItem,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getVisitsControllerGetOneQueryKey } from "@/api/generated/visits/visits";
import { EposCardPayment } from "./-epos-payment";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { translateApiError } from "@/lib/error-message";
import { formatMoney } from "@/lib/format";
import { newQueueItem, submitOrQueue, useVisitQueue } from "@/offline/offline-queue";
import { ProvisionalInvoiceActions } from "@/offline/provisional-invoice";
import type { QueueItemFor } from "@/offline/queue-types";
import { SyncHttpError } from "@/offline/sync-engine";

export type VisitInvoiceActionsProps = {
  visit: VisitItem;
};

/**
 * FIELD/office visit-detail invoice issuance. Visibility is server-driven
 * via `visit.canIssueInvoice` / `visit.invoice` — never derived client-side.
 */
export function VisitInvoiceActions({ visit }: VisitInvoiceActionsProps) {
  const { t } = useTranslation("visits");
  const { t: te } = useTranslation("errors");
  const { t: to } = useTranslation("offline");
  const queryClient = useQueryClient();
  const { user } = useRouteContext({ from: "/_shell" });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const issueKey = useRef(crypto.randomUUID());
  const queuedDraft = useVisitQueue(user.id, visit.id).find(
    (item): item is QueueItemFor<"draft_invoice"> => item.type === "draft_invoice",
  );

  const invoice = visit.invoice ?? null;
  const canIssue = visit.canIssueInvoice === true;

  const line = buildLineAmounts({
    description: "x",
    quantity: "1.000",
    unitPrice: Number(visit.chargedAmount).toFixed(2),
    vatRate: "20.00",
  });

  async function handleIssue() {
    setIssuing(true);
    try {
      // Offline (or with unsynced work on this visit) this becomes a DRAFT-<uuid>
      // invoice in the sync queue; the server assigns the real number on sync.
      const id = issueKey.current;
      const outcome = await submitOrQueue(
        newQueueItem(
          user.id,
          "draft_invoice",
          { visit: { visitId: visit.id }, provisionalNumber: provisionalInvoiceNumber(id) },
          id,
        ),
      );
      if (outcome.queued) {
        toast.success(to("toast.queued"));
      } else {
        toast.success(t("invoice.issued", { number: outcome.result.number ?? "" }));
      }
      setConfirmOpen(false);
      issueKey.current = crypto.randomUUID();
      await queryClient.invalidateQueries({
        queryKey: getVisitsControllerGetOneQueryKey(visit.id),
      });
    } catch (error) {
      toast.error(
        error instanceof SyncHttpError ? translateApiError(te, error.code) : te("unknown"),
      );
    } finally {
      setIssuing(false);
    }
  }

  if (queuedDraft && (queuedDraft.status !== "synced" || !invoice?.number)) {
    return (
      <div
        className="rounded-xl border border-border/70 bg-surface-muted px-4 py-3"
        data-testid="visit-invoice-draft"
      >
        <ProvisionalInvoiceActions item={queuedDraft} />
      </div>
    );
  }

  if (invoice?.number) {
    return (
      <div
        className="flex flex-wrap items-center gap-3 rounded-xl border border-border/70 bg-surface-muted px-4 py-3"
        data-testid="visit-invoice-issued"
      >
        <p className="text-sm text-ink-muted">
          {t("invoice.numberLine", { number: invoice.number })}
        </p>
        <EposCardPayment
          invoiceId={invoice.id}
          mode="inline"
          onPaid={() => {
            void queryClient.invalidateQueries({
              queryKey: getVisitsControllerGetOneQueryKey(visit.id),
            });
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-testid="visit-invoice-pdf"
          onClick={() =>
            window.open(
              `/api/invoices/${invoice.id}/pdf?copy=0`,
              "_blank",
              "noopener,noreferrer",
            )
          }
        >
          {t("invoice.downloadPdf")}
        </Button>
      </div>
    );
  }

  if (!canIssue) return null;

  return (
    <>
      <Button
        type="button"
        className="w-full sm:w-auto"
        data-testid="visit-issue-invoice"
        onClick={() => setConfirmOpen(true)}
      >
        {t("invoice.issue")}
      </Button>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("invoice.confirmTitle")}
        description={t("invoice.confirmDescription")}
        confirmLabel={t("invoice.confirm")}
        loading={issuing}
        onConfirm={() => void handleIssue()}
      >
        <dl className="space-y-2 text-sm" data-testid="visit-issue-confirm">
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("invoice.client")}</dt>
            <dd className="text-ink">{visit.site.clientName ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("invoice.site")}</dt>
            <dd className="text-ink">{visit.site.name}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("fields.date")}</dt>
            <dd className="text-ink">{visit.visitDate}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("fields.treatmentType")}</dt>
            <dd className="text-ink">
              {t(`treatmentTypes.${visit.treatmentType}` as const)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("invoice.net")}</dt>
            <dd className="text-ink">{formatMoney(Number(line.lineTotal))}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-muted">{t("invoice.vat")}</dt>
            <dd className="text-ink">{formatMoney(Number(line.vatAmount))}</dd>
          </div>
          <div className="flex justify-between gap-4 font-medium">
            <dt className="text-ink">{t("invoice.total")}</dt>
            <dd className="text-ink">
              {formatMoney(Number(line.lineTotal) + Number(line.vatAmount))}
            </dd>
          </div>
        </dl>
      </ConfirmDialog>
    </>
  );
}
