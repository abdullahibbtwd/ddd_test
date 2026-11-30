import { ScheduleStatus, type ScheduleStatus as ScheduleStatusT } from "@ddcrm/shared";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const PULSE_STATUSES = [
  ScheduleStatus.SERVICED,
  ScheduleStatus.UPCOMING,
  ScheduleStatus.OVERDUE,
  ScheduleStatus.NOT_STARTED,
  ScheduleStatus.ENDED,
  ScheduleStatus.ON_DEMAND,
] as const;

/** Cohesive forest-to-slate tonal palette with muted semantic accents. */
const BAR: Record<
  (typeof PULSE_STATUSES)[number],
  { fill: string; text: string }
> = {
  SERVICED: { fill: "#14452F", text: "#14452F" },
  UPCOMING: { fill: "#4A7C66", text: "#2F6B4F" },
  OVERDUE: { fill: "#A94442", text: "#9B3B3B" },
  NOT_STARTED: { fill: "#94A3B8", text: "#475569" },
  ENDED: { fill: "#64748B", text: "#475569" },
  ON_DEMAND: { fill: "#CBD5E1", text: "#64748B" },
};

const CHART_H = 132;

export function SchedulePulse({
  counts,
  totalSites,
}: {
  counts: Record<ScheduleStatusT, number>;
  totalSites: number;
}) {
  const { t } = useTranslation("dashboard");
  const { t: tm } = useTranslation("month");
  const [hover, setHover] = useState<(typeof PULSE_STATUSES)[number] | null>(null);

  const columns = PULSE_STATUSES.map((status) => ({
    status,
    count: counts[status] ?? 0,
  })).filter((col) => col.count > 0);

  const max = Math.max(...columns.map((c) => c.count), 1);

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sections.thisMonth")}</CardTitle>
        <Link
          to="/month"
          className="inline-flex items-center gap-1 text-xs font-medium text-accent no-underline hover:underline"
        >
          {t("schedule.totalSites", { count: totalSites })}
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </CardHeader>

      <CardContent>
        {columns.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("empty")}</p>
        ) : (
          <ul
            className="flex items-end justify-between gap-2.5 sm:gap-4"
            role="list"
            style={{ minHeight: CHART_H + 54 }}
          >
            {columns.map(({ status, count }) => {
              const colors = BAR[status];
              const barH = Math.max(Math.round((count / max) * (CHART_H - 8)), 8);
              const dimmed = hover !== null && hover !== status;

              return (
                <li key={status} className="min-w-0 flex-1">
                  <Link
                    to="/month"
                    onMouseEnter={() => setHover(status)}
                    onMouseLeave={() => setHover(null)}
                    className={cn(
                      "group flex flex-col items-center gap-2 no-underline transition-opacity hover:no-underline",
                      dimmed && "opacity-40",
                    )}
                  >
                    <span
                      className="text-sm font-semibold tabular-nums"
                      style={{ color: colors.text }}
                    >
                      {count}
                    </span>

                    <span
                      className="flex w-full max-w-[3.25rem] items-end justify-center rounded-lg border border-border/50 bg-surface-muted p-1"
                      style={{ height: CHART_H }}
                      aria-hidden="true"
                    >
                      <span
                        className="w-full rounded-md transition-[height] duration-500 ease-out"
                        style={{
                          height: barH,
                          backgroundColor: colors.fill,
                        }}
                      />
                    </span>

                    <span className="w-full truncate text-center text-[11px] leading-tight font-medium text-ink-muted group-hover:text-ink sm:text-xs">
                      {tm(`tiles.${status}`)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
