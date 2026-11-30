import { Link } from "@tanstack/react-router";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { MoneyAmount } from "@/components/dashboard/money-amount";
import { cn } from "@/lib/utils";

const TONE = {
  bad: {
    dot: "bg-bad-ink",
    badgeText: "text-bad-ink",
    topBar: "border-t-2 border-t-bad-ink/70",
  },
  warn: {
    dot: "bg-warn-ink",
    badgeText: "text-warn-ink",
    topBar: "border-t-2 border-t-warn-ink/60",
  },
  ok: {
    dot: "bg-accent",
    badgeText: "text-accent",
    topBar: "border-t-2 border-t-accent/65",
  },
  neutral: {
    dot: "bg-ink-faint",
    badgeText: "text-ink-muted",
    topBar: "",
  },
} as const;

export function KpiTile({
  to,
  search,
  label,
  count,
  amount,
  icon: Icon,
  tone = "neutral",
  muted = false,
}: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  to: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  search?: any;
  label: string;
  count: number;
  amount?: number;
  icon: LucideIcon;
  tone?: keyof typeof TONE;
  muted?: boolean;
}) {
  const { t } = useTranslation("dashboard");
  const colors = TONE[tone];
  const hasItems = !muted && count > 0;

  return (
    <Link
      to={to}
      search={search}
      className={cn(
        "group flex flex-col overflow-hidden rounded-xl border border-border bg-surface no-underline",
        "shadow-card transition-all duration-150",
        "hover:-translate-y-[1px] hover:border-accent/40 hover:shadow-card-hover hover:no-underline",
        hasItems && colors.topBar,
      )}
    >
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg border border-border/80 bg-surface-muted text-ink-secondary transition-colors group-hover:border-accent/25 group-hover:text-accent">
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <ArrowUpRight
            className="size-3.5 text-ink-faint transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
            aria-hidden="true"
          />
        </div>

        <p className="mt-3 text-xs font-medium text-ink-muted">{label}</p>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <span
            className={cn(
              "text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums",
              hasItems ? "text-ink" : "text-ink-muted",
            )}
          >
            {count}
          </span>
          {amount !== undefined ? (
            <MoneyAmount amount={amount} size="sm" className="justify-end" />
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-1.5 border-t border-border-subtle bg-surface-muted/80 px-4 py-2 text-[11px] font-medium">
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            hasItems ? colors.dot : "bg-ok-ink/60",
          )}
          aria-hidden="true"
        />
        <span className={cn(hasItems ? colors.badgeText : "text-ink-muted")}>
          {hasItems ? t("kpi.needsAttention") : t("kpi.allClear")}
        </span>
      </div>
    </Link>
  );
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
      {children}
    </div>
  );
}
