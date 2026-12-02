import {
  monthOf,
  todayInSofia,
  type BatchCreatedItem,
  type BatchCreateResult,
} from "@ddcrm/shared";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useAreasControllerList } from "@/api/generated/areas/areas";
import {
  batchCreateInvoices,
  batchIssueInvoices,
} from "@/api/invoices-documents";
import { isApiRequestError } from "@/api/mutator";
import { Drawer } from "@/components/drawer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { translateApiError } from "@/lib/error-message";

type Step = "plan" | "created" | "issued";

/** "Клиент — Обект" label from API display names (never a raw id). */
export function batchItemLabel(
  t: TFunction<"invoices">,
  item: { clientName?: string; siteName?: string },
): string {
  const client = item.clientName?.trim();
  const site = item.siteName?.trim();
  if (client && site) return `${client} — ${site}`;
  return client || site || t("batchResult.unnamedSite");
}

export type BatchCreateResultViewProps = {
  result: BatchCreateResult;
  selected: Set<string>;
  onSelectedChange: (next: Set<string>) => void;
};

/**
 * Result of "Създай чернови": created (client + site names), skipped with reason,
 * failed, and the raw ids tucked away in a collapsed section.
 */
export function BatchCreateResultView({
  result,
  selected,
  onSelectedChange,
}: BatchCreateResultViewProps) {
  const { t } = useTranslation("invoices");
  const createdItems: BatchCreatedItem[] =
    result.createdItems ??
    (result.createdIds ?? []).map((invoiceId, index) => ({
      invoiceId,
      siteId: result.siteIds[index] ?? invoiceId,
    }));
  const dueSkipped = result.dueSkipped ?? [];
  const failedItems = result.failedItems ?? [];
  const selectableItems = createdItems.filter(
    (item): item is typeof item & { invoiceId: string } => !!item.invoiceId,
  );
  const createdIds = selectableItems.map((item) => item.invoiceId);

  return (
    <div className="space-y-4" data-testid="batch-result">
      <section className="space-y-2" data-testid="batch-created-list">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium" data-testid="batch-result-created">
            {t("batchResult.created", { count: result.created })}
          </p>
          {selectableItems.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onSelectedChange(new Set(createdIds))}
            >
              {t("batchSelectAll")}
            </Button>
          ) : null}
        </div>
        <ul className="max-h-64 space-y-1 overflow-auto text-sm">
          {selectableItems.map((item) => (
            <li key={item.invoiceId} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={selected.has(item.invoiceId)}
                aria-label={batchItemLabel(t, item)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(item.invoiceId);
                  else next.delete(item.invoiceId);
                  onSelectedChange(next);
                }}
              />
              <span>{batchItemLabel(t, item)}</span>
            </li>
          ))}
        </ul>
      </section>

      {result.skipped > 0 || dueSkipped.length > 0 ? (
        <section className="space-y-2" data-testid="batch-result-skipped">
          <p className="text-sm font-medium">
            {t("batchResult.skipped", { count: Math.max(result.skipped, dueSkipped.length) })}
          </p>
          <ul className="space-y-1 text-sm text-ink-muted">
            {dueSkipped.map((item) => (
              <li key={`${item.siteId}-${item.reason}`}>
                {batchItemLabel(t, item)}
                {t("metaSep")}
                {t(`batchResult.reason${item.reason}`)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {failedItems.length > 0 ? (
        <section className="space-y-2" data-testid="batch-result-failed">
          <p className="text-sm font-medium text-bad-ink">
            {t("batchResult.failed", { count: failedItems.length })}
          </p>
          <ul className="space-y-1 text-sm text-ink-muted">
            {failedItems.map((item, index) => (
              <li key={`${item.siteId ?? item.invoiceId ?? index}`}>
                {batchItemLabel(t, item)}
                {t("metaSep")}
                {item.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <details className="text-xs text-ink-muted" data-testid="batch-result-ids">
        <summary className="cursor-pointer">{t("batchResult.technical")}</summary>
        <div className="mt-2 space-y-2 font-mono">
          <div>
            <p className="font-sans font-medium">{t("batchResult.technicalInvoices")}</p>
            <p className="break-all">{createdIds.join(", ") || t("emDash")}</p>
          </div>
          <div>
            <p className="font-sans font-medium">{t("batchResult.technicalSites")}</p>
            <p className="break-all">{result.siteIds.join(", ") || t("emDash")}</p>
          </div>
        </div>
      </details>
    </div>
  );
}

export type InvoiceBatchDrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
};

export function InvoiceBatchDrawer({ open, onOpenChange, onDone }: InvoiceBatchDrawerProps) {
  const { t } = useTranslation("invoices");
  const { t: te } = useTranslation("errors");
  const [month, setMonth] = useState(() => monthOf(todayInSofia(new Date())));
  const [areaId, setAreaId] = useState("");
  const [step, setStep] = useState<Step>("plan");
  const [plan, setPlan] = useState<{ created: number; skipped: number; siteIds: string[] } | null>(
    null,
  );
  const [createResult, setCreateResult] = useState<BatchCreateResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [issueResult, setIssueResult] = useState<{
    issued: string[];
    failed: Array<{ id: string; reason: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Active areas only — ADMIN's unfiltered list is dominated by inactive e2e leftovers
  // and would hide real areas such as «Я Task23…» past pageSize 100.
  const areasQuery = useAreasControllerList({
    page: 1,
    pageSize: 100,
    isActive: true,
  });
  const areas = areasQuery.data?.data.items ?? [];

  function reset() {
    setStep("plan");
    setPlan(null);
    setCreateResult(null);
    setSelected(new Set());
    setIssueResult(null);
  }

  async function handlePreview() {
    setBusy(true);
    try {
      const res = await batchCreateInvoices({
        month,
        areaId: areaId || undefined,
        dryRun: true,
      });
      setPlan({
        created: res.data.created,
        skipped: res.data.skipped,
        siteIds: res.data.siteIds,
      });
      setStep("plan");
    } catch (err) {
      if (isApiRequestError(err)) toast.error(translateApiError(te, err.code));
      else toast.error(te("unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreate() {
    setBusy(true);
    try {
      const res = await batchCreateInvoices({
        month,
        areaId: areaId || undefined,
        dryRun: false,
      });
      const ids = (
        res.data.createdItems
          ?.map((item) => item.invoiceId)
          .filter((id): id is string => !!id) ??
        res.data.createdIds ??
        []
      );
      setCreateResult(res.data);
      setSelected(new Set(ids));
      setPlan({
        created: res.data.created,
        skipped: res.data.skipped,
        siteIds: res.data.siteIds,
      });
      setStep("created");
      toast.success(t("batchCreated", { count: res.data.created }));
    } catch (err) {
      if (isApiRequestError(err)) toast.error(translateApiError(te, err.code));
      else toast.error(te("unknown"));
    } finally {
      setBusy(false);
    }
  }

  async function handleIssue() {
    setBusy(true);
    try {
      const res = await batchIssueInvoices({
        invoiceIds: [...selected],
      });
      setIssueResult(res.data);
      setStep("issued");
      onDone?.();
    } catch (err) {
      if (isApiRequestError(err)) toast.error(translateApiError(te, err.code));
      else toast.error(te("unknown"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title={t("batchInvoicing")}
      className="sm:max-w-xl"
      footer={
        <div className="flex flex-wrap gap-2">
          {step === "plan" ? (
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => void handlePreview()}
                data-testid="batch-preview"
              >
                {t("batchPreview")}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleCreate()}
                data-testid="batch-create"
              >
                {t("batchCreate")}
              </Button>
            </>
          ) : null}
          {step === "created" ? (
            <Button
              type="button"
              disabled={busy || selected.size === 0}
              onClick={() => void handleIssue()}
              data-testid="batch-issue"
            >
              {t("batchIssueSelected")}
            </Button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4" data-testid="batch-drawer">
        <div className="space-y-2">
          <Label htmlFor="batch-month">{t("batchMonth")}</Label>
          <Input
            id="batch-month"
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            disabled={step !== "plan"}
            data-testid="batch-month"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="batch-area">{t("batchArea")}</Label>
          <select
            id="batch-area"
            className="flex h-10 w-full rounded-control border border-border bg-surface px-3 text-sm"
            value={areaId}
            onChange={(e) => setAreaId(e.target.value)}
            disabled={step !== "plan"}
            data-testid="batch-area"
          >
            <option value="">{t("batchAreaAll")}</option>
            {areas.map((area) => (
              <option key={area.id} value={area.id}>
                {area.name}
              </option>
            ))}
          </select>
        </div>

        {plan && step === "plan" ? (
          <p className="text-sm text-ink-muted" data-testid="batch-plan">
            {t("batchPlan", { created: plan.created, skipped: plan.skipped })}
          </p>
        ) : null}

        {step === "created" && createResult ? (
          <BatchCreateResultView
            result={createResult}
            selected={selected}
            onSelectedChange={setSelected}
          />
        ) : null}

        {step === "issued" && issueResult ? (
          <div className="space-y-2 text-sm" data-testid="batch-issue-results">
            <p>{t("batchIssueResults")}</p>
            <p>{t("batchIssued", { count: issueResult.issued.length })}</p>
            <p>{t("batchFailed", { count: issueResult.failed.length })}</p>
            {issueResult.failed.length > 0 ? (
              <ul className="space-y-1 text-ink-muted">
                {issueResult.failed.map((f) => {
                  const known = createResult?.createdItems?.find((item) => item.invoiceId === f.id);
                  const line = [known ? batchItemLabel(t, known) : t("batchResult.unnamedSite"), f.reason].join(
                    t("metaSep"),
                  );
                  return (
                    <li key={f.id} className="text-xs">
                      {line}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Drawer>
  );
}
