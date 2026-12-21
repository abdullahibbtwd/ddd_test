import { todayInSofia, VisitStatus, type VisitItem } from "@ddcrm/shared";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useVisitsControllerList } from "@/api/generated/visits/visits";
import { useAbility } from "@/auth/ability";
import { Drawer } from "@/components/drawer";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { translateApiError } from "@/lib/error-message";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { newQueueItem, submitOrQueue, useUserQueue } from "@/offline/offline-queue";
import { visitKeyOf } from "@/offline/queue-types";
import { SyncHttpError } from "@/offline/sync-engine";

export type SitesVisitsPanelProps = {
  siteId: string;
};

export function SitesVisitsPanel({ siteId }: SitesVisitsPanelProps) {
  const { t } = useTranslation("sites");
  const { t: tv } = useTranslation("visits");
  const { t: tp } = useTranslation("payments");
  const { t: te } = useTranslation("errors");
  const ability = useAbility();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [payVisit, setPayVisit] = useState<VisitItem | null>(null);
  const [amount, setAmount] = useState("");
  const [paidAt, setPaidAt] = useState(todayInSofia(new Date()));
  const [notes, setNotes] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const { t: to } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const queue = useUserQueue(user.id);
  // Visits with a draft invoice still waiting to sync can take a cash payment (Task 34).
  const queuedInvoiceVisits = useMemo(
    () =>
      new Set(
        queue
          .filter((item) => item.type === "draft_invoice" && item.status !== "synced")
          .map(visitKeyOf),
      ),
    [queue],
  );

  const canCreate = ability.can("create", "Visit");
  const canPay = ability.can("create", "Payment");

  const listQuery = useVisitsControllerList({ siteId, page, pageSize });
  const items = useMemo(
    () => (listQuery.data?.data.items ?? []) as VisitItem[],
    [listQuery.data],
  );
  const total = listQuery.data?.data.total ?? 0;
  const hasMore = page * pageSize < total;

  async function handleSavePayment() {
    if (!payVisit) return;
    setSavingPayment(true);
    try {
      const outcome = await submitOrQueue(
        newQueueItem(user.id, "cash_payment", {
          visit: { visitId: payVisit.id },
          body: { amount, paidAt, notes: notes || null },
          display: { collectedByName: user.name },
        }),
      );
      setPayVisit(null);
      setAmount("");
      setNotes("");
      toast.success(outcome.queued ? to("toast.queued") : tp("savePayment"));
      void listQuery.refetch();
    } catch (error) {
      toast.error(
        error instanceof SyncHttpError ? translateApiError(te, error.code) : te("unknown"),
      );
    } finally {
      setSavingPayment(false);
    }
  }

  return (
    <div className="space-y-4" data-testid="visits-panel">
      {canCreate ? (
        <Button
          className="w-full"
          onClick={() =>
            void navigate({
              to: "/visits/new",
              search: { siteId },
            })
          }
        >
          <Plus className="size-4" aria-hidden="true" />
          {t("visits.new")}
        </Button>
      ) : null}

      {items.length === 0 && !listQuery.isLoading ? (
        <p
          className="rounded-xl border border-dashed border-border bg-surface-muted px-4 py-8 text-center text-sm text-ink-muted"
          data-testid="visits-empty"
        >
          {t("visits.empty")}
        </p>
      ) : null}

      <ul className="space-y-2.5">
        {items.map((visit) => {
          const cancelled = visit.status === VisitStatus.CANCELLED;
          const hasInvoice = !!visit.invoiceId || queuedInvoiceVisits.has(visit.id);
          return (
            <li
              key={visit.id}
              className="rounded-xl border border-border/90 bg-surface p-3.5 shadow-card transition-colors hover:border-accent/35"
            >
              <button
                type="button"
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-1 text-left",
                  cancelled && "text-ink-muted",
                )}
                onClick={() =>
                  void navigate({
                    to: "/visits/$id/edit",
                    params: { id: visit.id },
                  })
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <span className={cn("text-sm font-medium text-ink", cancelled && "line-through text-ink-muted")}>
                    {formatIsoDate(visit.visitDate)}
                    {t("visits.metaSep")}
                    {tv(`treatmentTypes.${visit.treatmentType}`)}
                  </span>
                  <span className={cn("num shrink-0 text-sm font-semibold text-ink", cancelled && "line-through text-ink-muted")}>
                    {formatMoney(visit.chargedAmount)}
                  </span>
                </div>
                {cancelled ? (
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <StatusBadge variant="bad">{t("visits.cancelled")}</StatusBadge>
                    {visit.cancelReason ? (
                      <span className="text-xs text-ink-muted">{visit.cancelReason}</span>
                    ) : null}
                  </div>
                ) : null}
              </button>
              {canPay && !cancelled ? (
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                  <span className="text-xs text-ink-muted">{tp("sectionTitle")}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    data-testid={`visit-add-payment-${visit.id}`}
                    disabled={!hasInvoice}
                    title={hasInvoice ? undefined : te("VISIT_NOT_INVOICED")}
                    onClick={() => {
                      setPaidAt(todayInSofia(new Date()));
                      setPayVisit(visit);
                    }}
                  >
                    {tp("addPayment")}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {hasMore ? (
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => setPage((p) => p + 1)}
          disabled={listQuery.isFetching}
        >
          {t("visits.loadMore")}
        </Button>
      ) : null}

      <Drawer
        open={!!payVisit}
        onOpenChange={(open) => {
          if (!open) setPayVisit(null);
        }}
        title={tp("addPayment")}
      >
        <div className="space-y-4 p-4" data-testid="visit-payment-drawer">
          <div className="space-y-1">
            <Label htmlFor="visit-pay-amount">{tp("fields.amount")}</Label>
            <Input
              id="visit-pay-amount"
              data-testid="visit-payment-amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              inputMode="decimal"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="visit-pay-date">{tp("fields.paidAt")}</Label>
            <DateInput
              id="visit-pay-date"
              value={paidAt}
              onChange={setPaidAt}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="visit-pay-notes">{tp("fields.notes")}</Label>
            <Input
              id="visit-pay-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <Button
            className="w-full"
            data-testid="visit-payment-save"
            disabled={!amount || savingPayment}
            onClick={() => void handleSavePayment()}
          >
            {tp("savePayment")}
          </Button>
        </div>
      </Drawer>
    </div>
  );
}
