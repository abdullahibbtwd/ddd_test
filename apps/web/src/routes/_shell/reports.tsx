import { ReportKind } from "@ddcrm/shared";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Banknote,
  CalendarClock,
  ClipboardCheck,
  FlaskConical,
  Receipt,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_shell/reports")({
  component: ReportsLandingPage,
});

const KINDS = [
  ReportKind.REVENUE,
  ReportKind.SERVICE_COVERAGE,
  ReportKind.OUTSTANDING,
  ReportKind.CASH,
  ReportKind.EXPIRATIONS,
  ReportKind.PRODUCTS,
] as const;

type ReportKindCard = (typeof KINDS)[number];

type ReportCardTheme = {
  icon: LucideIcon;
  iconWell: string;
};

const CARD_THEME: Record<ReportKindCard, ReportCardTheme> = {
  [ReportKind.REVENUE]: {
    icon: Receipt,
    iconWell: "bg-accent-tint text-accent ring-accent/15",
  },
  [ReportKind.SERVICE_COVERAGE]: {
    icon: ClipboardCheck,
    iconWell: "bg-[#EFF6FF] text-[#1E4B6B] ring-[#1E4B6B]/15",
  },
  [ReportKind.OUTSTANDING]: {
    icon: Banknote,
    iconWell: "bg-warn-bg text-warn-ink ring-warn-ink/15",
  },
  [ReportKind.CASH]: {
    icon: Wallet,
    iconWell: "bg-ok-bg text-ok-ink ring-ok-ink/15",
  },
  [ReportKind.EXPIRATIONS]: {
    icon: CalendarClock,
    iconWell: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  },
  [ReportKind.PRODUCTS]: {
    icon: FlaskConical,
    iconWell: "bg-surface-subtle text-ink-secondary ring-border",
  },
};

function ReportsLandingPage() {
  const { t } = useTranslation("reports");

  return (
    <div data-testid="reports-landing">
      <PageHeader title={t("landing.title")} description={t("landing.description")} />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {KINDS.map((kind, index) => {
          const theme = CARD_THEME[kind];
          const Icon = theme.icon;
          return (
            <li
              key={kind}
              className="animate-[report-card-in_420ms_ease-out_both]"
              style={{ animationDelay: `${index * 45}ms` }}
            >
              <Link
                to="/reports/$kind"
                params={{ kind: kind.toLowerCase().replace(/_/g, "-") }}
                data-testid={`report-card-${kind}`}
                className={cn(
                  "group flex h-full min-h-[12rem] flex-col rounded-xl border border-border/90 bg-surface p-5 no-underline",
                  "shadow-card transition-all duration-200",
                  "hover:-translate-y-0.5 hover:border-accent/35 hover:shadow-card-hover hover:no-underline",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={cn(
                      "flex size-10 items-center justify-center rounded-xl ring-1 ring-inset transition-transform duration-200",
                      "group-hover:scale-105",
                      theme.iconWell,
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="size-4 text-ink-faint transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
                    aria-hidden="true"
                  />
                </div>

                <div className="mt-4 flex flex-1 flex-col">
                  <span className="font-brand text-[17px] font-semibold tracking-[-0.015em] text-ink">
                    {t(`kinds.${kind}.title`)}
                  </span>
                  <span className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-ink-muted">
                    {t(`kinds.${kind}.description`)}
                  </span>
                  <span className="mt-auto flex items-center gap-1.5 border-t border-border/60 pt-3.5 text-xs font-semibold text-accent">
                    {t("landing.open")}
                    <ArrowUpRight
                      className="size-3.5 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                      aria-hidden="true"
                    />
                  </span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
