import { ErrorCode } from "@ddcrm/shared";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { CloudOff, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Drawer } from "@/components/drawer";
import { StatusBadge, type StatusVariant } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  discardItem,
  retryItem,
  syncNow,
  useIsOnline,
  useOfflineQueueState,
  useUserQueue,
} from "./offline-queue";
import { isBlocked, VISIT_MISSING } from "./sync-engine";
import type { QueueError, QueueItem } from "./queue-types";

const KNOWN_CODES = new Set<string>(Object.values(ErrorCode));

/** Translated API error, falling back to the server's own message. */
export function useQueueErrorText() {
  const { t } = useTranslation("offline");
  const { t: te } = useTranslation("errors");
  return (error: QueueError) => {
    if (error.code === VISIT_MISSING) return t("errors.visitMissing");
    return KNOWN_CODES.has(error.code)
      ? te(error.code as keyof typeof ErrorCode)
      : error.message || te("unknown");
  };
}

export function useDescribeQueueItem() {
  const { t } = useTranslation("offline");
  const { t: tv } = useTranslation("visits");
  const { t: tp } = useTranslation("products");
  return (item: QueueItem): string => {
    switch (item.type) {
      case "visit":
        return t("item.visit", {
          site: item.payload.display.siteName,
          date: formatIsoDate(item.payload.body.visitDate),
          type: tv(`treatmentTypes.${item.payload.body.treatmentType}`),
        });
      case "visit_product":
        return t("item.product", {
          product: item.payload.display.productName,
          quantity: item.payload.body.quantity,
          unit: tp(`units.${item.payload.body.unit}`),
        });
      case "point_checks":
        return t("item.checks", { count: item.payload.body.checks.length });
      case "draft_invoice":
        return t("item.invoice", {
          number: item.result?.number ?? item.payload.provisionalNumber,
        });
      case "cash_payment":
        return t("item.cash", { amount: formatMoney(Number(item.payload.body.amount)) });
    }
  };
}

function statusOf(
  item: QueueItem,
  all: QueueItem[],
): { variant: StatusVariant; key: string } {
  if (item.status === "synced") return { variant: "ok", key: "status.synced" };
  if (item.status === "failed") return { variant: "bad", key: "status.failed" };
  if (item.status === "syncing") return { variant: "info", key: "status.syncing" };
  if (isBlocked(item, all)) return { variant: "neutral", key: "status.blocked" };
  return { variant: "warn", key: "status.pending" };
}

export function QueueItemRow({ item, all }: { item: QueueItem; all: QueueItem[] }) {
  const { t } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const describe = useDescribeQueueItem();
  const errorText = useQueueErrorText();
  const navigate = useNavigate();
  const online = useIsOnline();
  const status = statusOf(item, all);

  return (
    <li
      className="space-y-2 py-3 first:pt-0 last:pb-0"
      data-testid={`sync-item-${item.id}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-sm text-ink">{describe(item)}</span>
        <StatusBadge variant={status.variant} data-testid="sync-item-status">
          {t(status.key as "status.pending")}
        </StatusBadge>
      </div>
      {item.error ? (
        <p role="alert" className="text-xs text-bad-ink" data-testid="sync-item-error">
          {errorText(item.error)}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {item.type === "visit" && item.status !== "synced" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() =>
              void navigate({
                to: "/visits/new",
                search: { siteId: item.payload.body.siteId, pending: item.id },
              })
            }
          >
            {t("actions.open")}
          </Button>
        ) : null}
        {item.status === "failed" ? (
          <>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!online}
              data-testid="sync-item-retry"
              onClick={() => void retryItem(user.id, item.id)}
            >
              {t("actions.retry")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-bad-ink hover:bg-bad-bg hover:text-bad-ink"
              data-testid="sync-item-discard"
              onClick={() => void discardItem(user.id, item.id)}
            >
              {t("actions.discard")}
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** Header badge «N чакащи синхронизация» + the queue drawer it opens. */
export function SyncStatus() {
  const { t } = useTranslation("offline");
  const { user } = useRouteContext({ from: "/_shell" });
  const online = useIsOnline();
  const { syncing } = useOfflineQueueState();
  const items = useUserQueue(user.id);
  const [open, setOpen] = useState(false);

  const waiting = items.filter((item) => item.status !== "synced");
  const failed = waiting.some((item) => item.status === "failed");
  if (online && waiting.length === 0 && !open) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="sync-badge"
        className={cn(
          "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors",
          failed
            ? "border-bad-ink/25 bg-bad-bg text-bad-ink"
            : "border-warn-ink/25 bg-warn-bg text-warn-ink",
        )}
      >
        {online ? (
          <RefreshCw
            className={cn("size-3.5", syncing && "animate-spin")}
            aria-hidden="true"
          />
        ) : (
          <CloudOff className="size-3.5" aria-hidden="true" />
        )}
        {!online ? <span data-testid="sync-offline">{t("badge.offline")}</span> : null}
        {waiting.length > 0 ? (
          <span data-testid="sync-pending-count">
            {t("badge.pending", { count: waiting.length })}
          </span>
        ) : null}
      </button>

      <Drawer open={open} onOpenChange={setOpen} title={t("queue.title")}>
        <div className="space-y-4 p-4" data-testid="sync-queue">
          <p className="text-sm text-ink-muted">
            {online ? t("queue.onlineHint") : t("queue.offlineHint")}
          </p>
          {items.length === 0 ? (
            <p className="text-sm text-ink-muted">{t("queue.empty")}</p>
          ) : (
            <ul className="divide-y divide-border/70">
              {items.map((item) => (
                <QueueItemRow key={item.id} item={item} all={items} />
              ))}
            </ul>
          )}
          <Button
            className="w-full"
            disabled={!online || syncing || waiting.length === 0}
            data-testid="sync-now"
            onClick={() => void syncNow(user.id)}
          >
            {syncing ? t("queue.syncing") : t("queue.syncNow")}
          </Button>
        </div>
      </Drawer>
    </>
  );
}
