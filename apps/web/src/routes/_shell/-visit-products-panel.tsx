import {
  MeasurementUnit,
  MonitoringPointStatus,
  type MeasurementUnit as MeasurementUnitT,
  type MonitoringPointStatus as MonitoringPointStatusT,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useMonitoringControllerListChecks } from "@/api/generated/monitoring/monitoring";
import {
  useVisitProductsControllerList,
  useVisitProductsControllerRemove,
} from "@/api/generated/visit-products/visit-products";
import { getVisitsControllerGetOneQueryKey } from "@/api/generated/visits/visits";
import { apiFetch, isApiRequestError } from "@/api/mutator";
import { useAbility } from "@/auth/ability";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Drawer } from "@/components/drawer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { translateApiError } from "@/lib/error-message";
import { newQueueItem, submitOrQueue, useVisitQueue } from "@/offline/offline-queue";
import { useOfflineReferenceData } from "@/offline/reference-data";
import { SyncHttpError } from "@/offline/sync-engine";
import { useDescribeQueueItem } from "@/offline/sync-status";
import { StatusBadge } from "@/components/status-badge";
import { ClientSignatureSection } from "./-client-signature";

const UNITS = Object.values(MeasurementUnit);
const STATUSES = Object.values(MonitoringPointStatus);

export type VisitProductsPanelProps = {
  visitId: string;
  siteId: string;
  /** Server-computed; UI must not derive email eligibility. */
  canEmailServiceReport?: boolean;
  /** Prefill for email confirmation (client billing email). */
  defaultEmailTo?: string | null;
  /** Set when the client has signed the service report. */
  clientSignature?: { signedName: string; signedAt: string } | null;
};

export function VisitProductsPanel({
  visitId,
  siteId,
  canEmailServiceReport = false,
  defaultEmailTo = null,
  clientSignature = null,
}: VisitProductsPanelProps) {
  const { t } = useTranslation("products");
  const { t: te } = useTranslation("errors");
  const ability = useAbility();
  const queryClient = useQueryClient();
  const pendingDrop = useRef<(() => Promise<void>) | null>(null);
  const [dropOpen, setDropOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(defaultEmailTo ?? "");
  const [emailing, setEmailing] = useState(false);
  const [queuedJobId, setQueuedJobId] = useState<string | null>(null);

  const { t: to } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const describeQueued = useDescribeQueueItem();
  const productsQuery = useVisitProductsControllerList(visitId);
  const checksQuery = useMonitoringControllerListChecks(visitId);
  const { products: pickerItems, points: activePoints } = useOfflineReferenceData(siteId);
  const queued = useVisitQueue(user.id, visitId).filter(
    (item) =>
      item.status !== "synced" &&
      (item.type === "visit_product" || item.type === "point_checks"),
  );

  const removeProduct = useVisitProductsControllerRemove();
  const [submitting, setSubmitting] = useState(false);

  const frozen = productsQuery.data?.data.frozen ?? checksQuery.data?.data.frozen ?? false;
  const canWrite = ability.can("manage", "VisitProduct") && !frozen;

  const [productDrawer, setProductDrawer] = useState(false);
  const [checksDrawer, setChecksDrawer] = useState(false);
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<MeasurementUnitT>(MeasurementUnit.ML);
  const [notes, setNotes] = useState("");
  const [checkStatus, setCheckStatus] = useState<Record<string, MonitoringPointStatusT>>({});

  const visitProducts = productsQuery.data?.data.items ?? [];
  const checks = checksQuery.data?.data.items ?? [];
  const checkByPoint = useMemo(() => {
    const map = new Map(checks.map((c) => [c.pointId, c]));
    return map;
  }, [checks]);

  function askBeforeReportChange(action: () => Promise<boolean>) {
    const run = async () => {
      const hadSignature = clientSignature != null;
      const ok = await action();
      if (!ok) return;
      if (hadSignature) {
        toast.success(t("signature.cleared"));
        await queryClient.invalidateQueries({
          queryKey: getVisitsControllerGetOneQueryKey(visitId),
        });
      }
    };
    if (clientSignature) {
      pendingDrop.current = run;
      setDropOpen(true);
      return;
    }
    void run();
  }

  function requestAddProduct() {
    if (!productId || !(Number(quantity) > 0)) return;
    askBeforeReportChange(handleAddProduct);
  }

  /** Sends now when online; queues for sync when offline (Task 34). */
  async function submitVisitChild(item: Parameters<typeof submitOrQueue>[0]): Promise<boolean> {
    setSubmitting(true);
    try {
      const outcome = await submitOrQueue(item);
      if (outcome.queued) toast.success(to("toast.queued"));
      return true;
    } catch (error) {
      toast.error(
        error instanceof SyncHttpError ? translateApiError(te, error.code) : te("unknown"),
      );
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddProduct(): Promise<boolean> {
    const productName = pickerItems.find((p) => p.id === productId)?.name ?? "";
    const ok = await submitVisitChild(
      newQueueItem(user.id, "visit_product", {
        visit: { visitId },
        body: { productId, quantity, unit, notes: notes || null },
        display: { productName },
      }),
    );
    if (!ok) return false;
    setProductDrawer(false);
    setProductId("");
    setQuantity("1");
    setNotes("");
    void productsQuery.refetch();
    return true;
  }

  function requestRemove(id: string) {
    askBeforeReportChange(() => handleRemove(id));
  }

  async function handleRemove(id: string): Promise<boolean> {
    try {
      await removeProduct.mutateAsync({ id });
      void productsQuery.refetch();
      return true;
    } catch (error) {
      toast.error(
        isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"),
      );
      return false;
    }
  }

  function openChecksDrawer() {
    const initial: Record<string, MonitoringPointStatusT> = {};
    for (const point of activePoints) {
      const existing = checkByPoint.get(point.id);
      initial[point.id] = (existing?.status as MonitoringPointStatusT) ?? MonitoringPointStatus.OK;
    }
    setCheckStatus(initial);
    setChecksDrawer(true);
  }

  function requestSaveChecks() {
    askBeforeReportChange(handleSaveChecks);
  }

  async function handleSaveChecks(): Promise<boolean> {
    const ok = await submitVisitChild(
      newQueueItem(user.id, "point_checks", {
        visit: { visitId },
        body: {
          checks: Object.entries(checkStatus).map(([pointId, status]) => ({
            pointId,
            status,
            notes: null,
          })),
        },
        display: {
          pointLabels: Object.fromEntries(activePoints.map((p) => [p.id, p.label])),
        },
      }),
    );
    if (!ok) return false;
    setChecksDrawer(false);
    void checksQuery.refetch();
    return true;
  }

  function openReport() {
    window.open(`/api/visits/${visitId}/service-report?copy=0`, "_blank", "noopener,noreferrer");
  }

  async function handleEmail() {
    setEmailing(true);
    try {
      const body =
        emailTo.trim() !== "" ? { to: emailTo.trim() } : {};
      const res = await apiFetch<{ data: { jobId: string } }>(
        `/api/visits/${visitId}/service-report/email`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      setQueuedJobId(res.data.jobId);
      setEmailOpen(false);
      toast.success(t("report.queued", { jobId: res.data.jobId }));
    } catch (error) {
      toast.error(
        isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"),
      );
    } finally {
      setEmailing(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="visit-products-panel">
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("visit.section")}</CardTitle>
            {canWrite ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="visit-add-product"
                onClick={() => setProductDrawer(true)}
              >
                {t("visit.add")}
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3">
            {frozen ? (
              <p className="text-xs text-ink-muted" data-testid="visit-products-frozen">
                {t("visit.frozen")}
              </p>
            ) : null}
            {visitProducts.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("visit.empty")}</p>
            ) : (
              <ul className="divide-y divide-border/70">
                {visitProducts.map((vp) => {
                  const line = `${vp.productName} · ${vp.quantity} ${t(`units.${vp.unit}` as const)}`;
                  return (
                    <li
                      key={vp.id}
                      className="flex items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0"
                      data-testid={`visit-product-${vp.id}`}
                    >
                      <span className="text-ink">{line}</span>
                      {canWrite ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => requestRemove(vp.id)}
                        >
                          {t("visit.remove")}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("points.section")}</CardTitle>
            {canWrite && activePoints.length > 0 ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-testid="visit-mark-checks"
                onClick={openChecksDrawer}
              >
                {t("points.mark")}
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="space-y-3">
            {frozen ? (
              <p className="text-xs text-ink-muted" data-testid="visit-checks-frozen">
                {t("points.frozen")}
              </p>
            ) : null}
            {activePoints.length === 0 ? (
              <p className="text-sm text-ink-muted">{t("points.empty")}</p>
            ) : (
              <ul className="divide-y divide-border/70">
                {activePoints.map((point) => {
                  const check = checkByPoint.get(point.id);
                  const label = `${point.label} (${point.type})`;
                  return (
                    <li key={point.id} className="flex justify-between py-2.5 text-sm first:pt-0 last:pb-0">
                      <span className="text-ink">{label}</span>
                      <span className="text-ink-muted">
                        {check
                          ? t(`points.status.${check.status}` as const)
                          : t("points.unchecked")}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {queued.length > 0 ? (
        <ul
          className="space-y-2 rounded-xl border border-warn-ink/20 bg-warn-bg px-4 py-3"
          data-testid="visit-queued-children"
        >
          {queued.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-ink">{describeQueued(item)}</span>
              <StatusBadge variant={item.status === "failed" ? "bad" : "warn"}>
                {item.status === "failed" ? to("status.failed") : to("status.pending")}
              </StatusBadge>
            </li>
          ))}
        </ul>
      ) : null}

      <ClientSignatureSection visitId={visitId} clientSignature={clientSignature} />

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <Button
          type="button"
          variant="secondary"
          className="w-full sm:w-auto"
          data-testid="visit-download-report"
          onClick={openReport}
        >
          {t("report.download")}
        </Button>
        {canEmailServiceReport ? (
          <Button
            type="button"
            variant="secondary"
            className="w-full sm:w-auto"
            data-testid="visit-email-report"
            onClick={() => {
              setEmailTo(defaultEmailTo ?? "");
              setEmailOpen(true);
            }}
          >
            {t("report.email")}
          </Button>
        ) : null}
      </div>

      {queuedJobId ? (
        <p className="text-sm text-ink-muted" data-testid="visit-email-queued">
          {t("report.queued", { jobId: queuedJobId })}
        </p>
      ) : null}

      <ConfirmDialog
        open={dropOpen}
        onOpenChange={setDropOpen}
        title={t("signature.dropTitle")}
        description={t("signature.dropDescription")}
        confirmLabel={t("signature.dropConfirm")}
        onConfirm={() => {
          const action = pendingDrop.current;
          pendingDrop.current = null;
          setDropOpen(false);
          if (action) void action();
        }}
      />

      <ConfirmDialog
        open={emailOpen}
        onOpenChange={setEmailOpen}
        title={t("report.emailTitle")}
        description={t("report.emailDescription")}
        confirmLabel={t("report.emailConfirm")}
        loading={emailing}
        onConfirm={() => void handleEmail()}
      >
        <div className="space-y-2" data-testid="visit-email-confirm">
          <Label htmlFor="service-report-to">{t("report.recipient")}</Label>
          <Input
            id="service-report-to"
            type="email"
            value={emailTo}
            onChange={(e) => setEmailTo(e.target.value)}
            placeholder="email@example.com"
            data-testid="visit-email-to"
          />
        </div>
      </ConfirmDialog>

      <Drawer
        open={productDrawer}
        onOpenChange={setProductDrawer}
        title={t("visit.add")}
      >
        <div className="space-y-4 p-4" data-testid="visit-product-drawer">
          <div className="space-y-1">
            <Label>{t("visit.picker")}</Label>
            <Select
              value={productId || undefined}
              onValueChange={(id) => {
                setProductId(id);
                const selected = pickerItems.find((p) => p.id === id);
                if (selected?.defaultUnit) {
                  setUnit(selected.defaultUnit as MeasurementUnitT);
                }
              }}
            >
              <SelectTrigger data-testid="visit-product-picker">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pickerItems.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>{t("visit.quantity")}</Label>
            <Input
              data-testid="visit-product-quantity"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              inputMode="decimal"
            />
          </div>
          <div className="space-y-1">
            <Label>{t("visit.unit")}</Label>
            <Select value={unit} onValueChange={(v) => setUnit(v as MeasurementUnitT)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {UNITS.map((u) => (
                  <SelectItem key={u} value={u}>
                    {t(`units.${u}` as const)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>{t("visit.notes")}</Label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <Button
            className="w-full"
            data-testid="visit-product-save"
            disabled={!productId || submitting}
            onClick={requestAddProduct}
          >
            {t("save")}
          </Button>
        </div>
      </Drawer>

      <Drawer open={checksDrawer} onOpenChange={setChecksDrawer} title={t("points.mark")}>
        <div className="space-y-3 p-4" data-testid="visit-checks-drawer">
          {activePoints.map((point) => {
            const label = `${point.label} (${point.type})`;
            return (
            <div key={point.id} className="flex items-center justify-between gap-2">
              <span className="text-sm">{label}</span>
              <Select
                value={checkStatus[point.id] ?? MonitoringPointStatus.OK}
                onValueChange={(v) =>
                  setCheckStatus((prev) => ({
                    ...prev,
                    [point.id]: v as MonitoringPointStatusT,
                  }))
                }
              >
                <SelectTrigger className="w-[140px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {t(`points.status.${s}` as const)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            );
          })}
          <Button
            className="w-full"
            data-testid="visit-checks-save"
            disabled={submitting}
            onClick={requestSaveChecks}
          >
            {t("save")}
          </Button>
        </div>
      </Drawer>
    </div>
  );
}
