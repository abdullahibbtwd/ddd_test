import {
  MeasurementUnit,
  MonitoringPointStatus,
  provisionalInvoiceNumber,
  todayInSofia,
  type MeasurementUnit as MeasurementUnitT,
  type MonitoringPointStatus as MonitoringPointStatusT,
} from "@ddcrm/shared";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { ArrowLeft, CloudOff } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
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
import { formatIsoDate, formatMoney } from "@/lib/format";
import {
  newQueueItem,
  submitOrQueue,
  useUserQueue,
  useVisitQueue,
} from "./offline-queue";
import { useOfflineReferenceData } from "./reference-data";
import { ProvisionalInvoiceActions } from "./provisional-invoice";
import { QueueItemRow, useDescribeQueueItem } from "./sync-status";
import type { QueueItem, QueueItemFor } from "./queue-types";

const UNITS = Object.values(MeasurementUnit);
const STATUSES = Object.values(MonitoringPointStatus);

/**
 * A visit recorded offline (`/visits/new?pending=<id>`). Products, point checks,
 * a draft invoice and a cash payment are queued against it and replayed after
 * the visit itself syncs.
 */
export function PendingVisitView({ id }: { id: string }) {
  const { t } = useTranslation("offline");
  const { t: tv } = useTranslation("visits");
  const navigate = useNavigate();
  const { user } = useRouteContext({ from: "/_shell" });
  const queue = useUserQueue(user.id);
  const visit = queue.find(
    (item): item is QueueItemFor<"visit"> => item.id === id && item.type === "visit",
  );
  const steps = useVisitQueue(user.id, id);

  if (!visit) {
    return (
      <div className="mx-auto max-w-lg py-8" data-testid="pending-visit-missing">
        <Card>
          <CardContent className="space-y-4">
            <p className="text-sm text-ink-muted">{t("pending.missing")}</p>
            <Button variant="secondary" onClick={() => void navigate({ to: "/visits" })}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {tv("back")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { body, display } = visit.payload;
  const serverVisitId = visit.status === "synced" ? visit.result?.id : undefined;

  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="pending-visit">
      <PageHeader
        title={t("pending.title")}
        description={[display.clientName, display.siteName].filter(Boolean).join(" · ")}
        actions={
          <Button
            variant="secondary"
            onClick={() =>
              void navigate({
                to: "/sites",
                search: { siteId: body.siteId, tab: "visits" },
              })
            }
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {tv("back")}
          </Button>
        }
      />

      {serverVisitId ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ok-ink/20 bg-ok-bg px-4 py-3 text-sm text-ok-ink"
          data-testid="pending-visit-synced"
        >
          <span>{t("pending.synced")}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void navigate({ to: "/visits/$id/edit", params: { id: serverVisitId } })
            }
          >
            {t("pending.openVisit")}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-warn-ink/20 bg-warn-bg px-4 py-3 text-sm text-warn-ink">
          <CloudOff className="size-4 shrink-0" aria-hidden="true" />
          <span>{t("pending.notice")}</span>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{tv("sections.details")}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-ink-muted">{tv("fields.date")}</dt>
              <dd className="text-ink">{formatIsoDate(body.visitDate)}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">{tv("fields.treatmentType")}</dt>
              <dd className="text-ink">{tv(`treatmentTypes.${body.treatmentType}`)}</dd>
            </div>
            {body.chargedAmount !== undefined ? (
              <div>
                <dt className="text-ink-muted">{tv("fields.amount")}</dt>
                <dd className="num text-ink">{formatMoney(body.chargedAmount)}</dd>
              </div>
            ) : null}
            {body.amountCollected !== undefined && body.paymentMethod ? (
              <div>
                <dt className="text-ink-muted">{tv("fields.amountCollected")}</dt>
                <dd className="num text-ink">
                  {formatMoney(body.amountCollected)} ·{" "}
                  {tv(`methods.${body.paymentMethod}`)}
                </dd>
              </div>
            ) : null}
            {body.notes ? (
              <div className="sm:col-span-2">
                <dt className="text-ink-muted">{tv("fields.notes")}</dt>
                <dd className="text-ink">{body.notes}</dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <ProductsCard visitId={id} siteId={body.siteId} steps={steps} />
        <ChecksCard visitId={id} siteId={body.siteId} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <InvoiceCard visitId={id} steps={steps} />
        <CashCard visitId={id} steps={steps} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("pending.steps")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="divide-y divide-border/70" data-testid="pending-visit-steps">
            {steps.map((item) => (
              <QueueItemRow key={item.id} item={item} all={queue} />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function useQueueAction() {
  const { t } = useTranslation("offline");
  return async (item: QueueItem): Promise<boolean> => {
    try {
      await submitOrQueue(item);
      toast.success(t("toast.queued"));
      return true;
    } catch {
      toast.error(t("toast.queueFailed"));
      return false;
    }
  };
}

function ProductsCard({
  visitId,
  siteId,
  steps,
}: {
  visitId: string;
  siteId: string;
  steps: QueueItem[];
}) {
  const { t } = useTranslation("offline");
  const { t: tp } = useTranslation("products");
  const { user } = useRouteContext({ from: "/_shell" });
  const describe = useDescribeQueueItem();
  const queueAction = useQueueAction();
  const { products } = useOfflineReferenceData(siteId);
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<MeasurementUnitT>(MeasurementUnit.ML);
  const added = steps.filter((item) => item.type === "visit_product");

  async function add() {
    const product = products.find((p) => p.id === productId);
    if (!product || !(Number(quantity) > 0)) return;
    const ok = await queueAction(
      newQueueItem(user.id, "visit_product", {
        visit: { localVisitId: visitId },
        body: { productId, quantity: Number(quantity).toFixed(3), unit, notes: null },
        display: { productName: product.name },
      }),
    );
    if (ok) {
      setProductId("");
      setQuantity("1");
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tp("visit.section")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {added.length > 0 ? (
          <ul className="space-y-1 text-sm text-ink" data-testid="pending-products">
            {added.map((item) => (
              <li key={item.id}>{describe(item)}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted">{tp("visit.empty")}</p>
        )}
        {products.length === 0 ? (
          <p className="text-xs text-ink-muted">{t("pending.noProducts")}</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>{tp("visit.picker")}</Label>
              <Select
                value={productId || undefined}
                onValueChange={(next) => {
                  setProductId(next);
                  const picked = products.find((p) => p.id === next);
                  if (picked?.defaultUnit)
                    setUnit(picked.defaultUnit as MeasurementUnitT);
                }}
              >
                <SelectTrigger data-testid="offline-product-picker">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {products.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>{tp("visit.quantity")}</Label>
                <Input
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  inputMode="decimal"
                  data-testid="offline-product-quantity"
                />
              </div>
              <div className="space-y-1">
                <Label>{tp("visit.unit")}</Label>
                <Select
                  value={unit}
                  onValueChange={(v) => setUnit(v as MeasurementUnitT)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {UNITS.map((u) => (
                      <SelectItem key={u} value={u}>
                        {tp(`units.${u}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={!productId || !(Number(quantity) > 0)}
              data-testid="offline-product-add"
              onClick={() => void add()}
            >
              {tp("visit.add")}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ChecksCard({ visitId, siteId }: { visitId: string; siteId: string }) {
  const { t } = useTranslation("offline");
  const { t: tp } = useTranslation("products");
  const { user } = useRouteContext({ from: "/_shell" });
  const queueAction = useQueueAction();
  const { points } = useOfflineReferenceData(siteId);
  const [statuses, setStatuses] = useState<Record<string, MonitoringPointStatusT>>({});

  async function save() {
    const pointLabels = Object.fromEntries(points.map((p) => [p.id, p.label]));
    await queueAction(
      newQueueItem(user.id, "point_checks", {
        visit: { localVisitId: visitId },
        body: {
          checks: points.map((p) => ({
            pointId: p.id,
            status: statuses[p.id] ?? MonitoringPointStatus.OK,
            notes: null,
          })),
        },
        display: { pointLabels },
      }),
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{tp("points.section")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {points.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("pending.noPoints")}</p>
        ) : (
          <>
            {points.map((point) => {
              const label = `${point.label} (${point.type})`;
              return (
                <div key={point.id} className="flex items-center justify-between gap-2">
                  <span className="text-sm">{label}</span>
                  <Select
                    value={statuses[point.id] ?? MonitoringPointStatus.OK}
                    onValueChange={(v) =>
                      setStatuses((prev) => ({
                        ...prev,
                        [point.id]: v as MonitoringPointStatusT,
                      }))
                    }
                  >
                    <SelectTrigger
                      className="w-[140px]"
                      data-testid={`offline-check-${point.id}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUSES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {tp(`points.status.${s}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              data-testid="offline-checks-save"
              onClick={() => void save()}
            >
              {t("pending.saveChecks")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function InvoiceCard({ visitId, steps }: { visitId: string; steps: QueueItem[] }) {
  const { t } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const queueAction = useQueueAction();
  const draft = steps.find(
    (item): item is QueueItemFor<"draft_invoice"> => item.type === "draft_invoice",
  );

  async function create() {
    const id = crypto.randomUUID();
    await queueAction(
      newQueueItem(
        user.id,
        "draft_invoice",
        {
          visit: { localVisitId: visitId },
          provisionalNumber: provisionalInvoiceNumber(id),
        },
        id,
      ),
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invoice.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {draft ? (
          <ProvisionalInvoiceActions item={draft} />
        ) : (
          <>
            <p className="text-sm text-ink-muted">{t("invoice.hint")}</p>
            <Button
              type="button"
              className="w-full"
              data-testid="offline-invoice-create"
              onClick={() => void create()}
            >
              {t("invoice.create")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function CashCard({ visitId, steps }: { visitId: string; steps: QueueItem[] }) {
  const { t } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const describe = useDescribeQueueItem();
  const queueAction = useQueueAction();
  const [amount, setAmount] = useState("");
  const hasInvoice = steps.some((item) => item.type === "draft_invoice");
  const payments = steps.filter((item) => item.type === "cash_payment");

  async function add() {
    if (!(Number(amount) > 0)) return;
    const ok = await queueAction(
      newQueueItem(user.id, "cash_payment", {
        visit: { localVisitId: visitId },
        body: {
          amount: Number(amount).toFixed(2),
          paidAt: todayInSofia(new Date()),
          notes: null,
        },
        display: { collectedByName: user.name },
      }),
    );
    if (ok) setAmount("");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("cash.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {payments.length > 0 ? (
          <ul className="space-y-1 text-sm text-ink" data-testid="pending-cash">
            {payments.map((item) => (
              <li key={item.id}>{describe(item)}</li>
            ))}
          </ul>
        ) : null}
        <div className="space-y-1">
          <Label htmlFor="offline-cash-amount">{t("cash.amount")}</Label>
          <Input
            id="offline-cash-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            disabled={!hasInvoice}
            data-testid="offline-cash-amount"
          />
        </div>
        <p className="text-xs text-ink-muted">
          {t("cash.collectedBy", { name: user.name })}
        </p>
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          disabled={!hasInvoice || !(Number(amount) > 0)}
          data-testid="offline-cash-add"
          onClick={() => void add()}
        >
          {t("cash.add")}
        </Button>
        {!hasInvoice ? (
          <p className="text-xs text-ink-muted">{t("cash.needsInvoice")}</p>
        ) : null}
        <StatusBadge variant="neutral">{t("cash.noCard")}</StatusBadge>
      </CardContent>
    </Card>
  );
}
