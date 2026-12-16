import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge, type StatusVariant } from "@/components/status-badge";
import { formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Label above a value, used in the client / document cards. */
export function Field({
  label,
  mono,
  children,
}: {
  label: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs text-ink-muted">{label}</dt>
      <dd className={cn("break-words text-ink", mono && "font-mono text-[13px]")}>
        {children}
      </dd>
    </div>
  );
}

/** Label on the left, money on the right. */
export function SummaryRow({
  label,
  value,
  tone = "default",
  strong,
}: {
  label: string;
  value: string;
  tone?: "default" | "paid" | "due" | "muted";
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-6">
      <dt className="text-ink-muted">{label}</dt>
      <dd
        className={cn(
          "num",
          strong && "text-base font-semibold",
          tone === "paid" && "font-semibold text-paid-bg",
          tone === "due" && "text-info-ink",
          tone === "muted" && "text-ink-muted",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export interface HistoryItem {
  id: string;
  sentAt?: string | null;
  failedAt?: string | null;
  createdAt: string;
  toAddress: string;
  error?: string | null;
}

/** E-mail style history: coloured state pill, date, recipient (and error, if any). */
export function HistoryList({
  title,
  emptyLabel,
  testId,
  items,
}: {
  title: string;
  emptyLabel: string;
  testId: string;
  items: HistoryItem[];
}) {
  const { t } = useTranslation("invoices");
  return (
    <div data-testid={testId}>
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-ink-muted uppercase">
        {title}
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-ink-muted">{emptyLabel}</p>
      ) : (
        <ul className="divide-y divide-border/70">
          {items.map((ev) => {
            const variant: StatusVariant = ev.sentAt
              ? "ok"
              : ev.failedAt
                ? "bad"
                : "warn";
            const state = ev.sentAt
              ? t("emailSent")
              : ev.failedAt
                ? t("emailFailed")
                : t("emailPending");
            const when = ev.sentAt ?? ev.failedAt ?? ev.createdAt;
            return (
              <li
                key={ev.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm first:pt-0 last:pb-0"
              >
                <StatusBadge variant={variant}>{state}</StatusBadge>
                <span className="num text-ink-muted">
                  {formatIsoDate(when.slice(0, 10))}
                </span>
                <span className="min-w-0 break-all text-ink">{ev.toAddress}</span>
                {ev.error ? (
                  <span className="w-full text-xs text-bad-ink">{ev.error}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
