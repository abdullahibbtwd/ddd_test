import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MoneyAmount } from "@/components/dashboard/money-amount";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const BUCKETS = [
  { key: "not_due", color: "#94A3B8", labelKey: "aging.bucketNotDue" as const },
  { key: "0_30", color: "#1F6F54", labelKey: "aging.bucket0_30" as const },
  { key: "31_60", color: "#6BBF8A", labelKey: "aging.bucket31_60" as const },
  { key: "61_90", color: "#C89B3C", labelKey: "aging.bucket61_90" as const },
  { key: "90_plus", color: "#A94442", labelKey: "aging.bucket90" as const },
] as const;

export function AgingBar({
  totals,
  counts,
}: {
  totals: {
    outstanding: number;
    /** D31: invoices whose due date is still ahead — part of the total, not of any overdue bucket. */
    not_due?: number;
    "0_30": number;
    "31_60": number;
    "61_90": number;
    "90_plus": number;
  };
  counts?: Partial<Record<(typeof BUCKETS)[number]["key"], number>>;
}) {
  const { t } = useTranslation("dashboard");
  const sum =
    (totals.not_due ?? 0) +
      totals["0_30"] +
      totals["31_60"] +
      totals["61_90"] +
      totals["90_plus"] || 1;

  return (
    <Card>
      <CardHeader className="items-end">
        <div>
          <CardTitle>{t("sections.aging")}</CardTitle>
          <p className="mt-0.5 text-xs text-ink-muted">{t("aging.totalUnpaid")}</p>
        </div>
        <MoneyAmount amount={totals.outstanding} size="lg" />
      </CardHeader>

      <CardContent>
        <div className="flex h-6 overflow-hidden rounded-lg bg-surface-subtle">
          {BUCKETS.map((bucket) => {
            const value = totals[bucket.key] ?? 0;
            if (value <= 0) return null;
            const pct = (value / sum) * 100;
            return (
              <div
                key={bucket.key}
                className="relative flex items-center justify-center overflow-hidden"
                style={{ width: `${pct}%`, backgroundColor: bucket.color, minWidth: 8 }}
                title={`${t(bucket.labelKey)}: ${value.toFixed(2)}`}
              >
                {pct >= 18 ? (
                  <span className="truncate px-1 text-[10px] font-semibold text-[#ffffff] tabular-nums">
                    {Math.round(pct)}%
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>

        <ul className="mt-4 divide-y divide-border/70">
          {BUCKETS.map((bucket) => {
            const value = totals[bucket.key] ?? 0;
            const count = counts?.[bucket.key];
            return (
              <li key={bucket.key}>
                <Link
                  to="/reports/$kind"
                  params={{ kind: "outstanding" }}
                  className={cn(
                    "-mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 text-sm no-underline",
                    "transition-colors hover:bg-bg hover:no-underline",
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="size-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: bucket.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-ink-secondary">{t(bucket.labelKey)}</span>
                    {count !== undefined ? (
                      <span className="text-xs text-ink-faint">
                        {t("aging.invoices", { count })}
                      </span>
                    ) : null}
                  </span>
                  <MoneyAmount amount={value} size="sm" />
                </Link>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
