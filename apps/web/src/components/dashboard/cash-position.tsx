import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { MoneyAmount } from "@/components/dashboard/money-amount";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function CashPositionStrip({
  collected,
  handedOver,
  outstanding,
}: {
  collected: number;
  handedOver: number;
  outstanding: number;
}) {
  const { t } = useTranslation("dashboard");
  const cells = [
    { label: t("cash.collected"), value: collected },
    { label: t("cash.handedOver"), value: handedOver },
    { label: t("cash.balance"), value: outstanding, emphasize: true },
  ] as const;

  return (
    <section className="overflow-hidden rounded-xl border border-sidebar-border bg-sidebar text-on-accent shadow-card">
      <div className="flex items-center justify-between gap-3 border-b border-[rgb(255_255_255/0.12)] px-5 py-3.5">
        <h2 className="type-section text-[#ffffff]">{t("sections.cashPosition")}</h2>
        <Link
          to="/cash"
          aria-label={t("sections.cashPosition")}
          className="flex size-7 items-center justify-center rounded-md text-[rgb(167_243_208/0.75)] no-underline transition-colors hover:bg-[rgb(255_255_255/0.1)] hover:text-[#ffffff] hover:no-underline"
        >
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
      <div className="grid divide-y divide-[rgb(255_255_255/0.12)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {cells.map((cell) => {
          const highlighted = "emphasize" in cell && cell.emphasize && cell.value > 0;
          return (
            <div
              key={cell.label}
              className={cn(
                "px-5 py-4",
                highlighted && "bg-[rgb(255_255_255/0.06)]",
              )}
            >
              <p className="text-xs font-medium text-[rgb(167_243_208/0.75)]">{cell.label}</p>
              <div className="mt-2">
                <MoneyAmount
                  amount={cell.value}
                  size="lg"
                  majorClassName={highlighted ? "text-accent-bright" : "text-[#ffffff]"}
                  minorClassName="text-[rgb(167_243_208/0.7)]"
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function CashEmployeesList({
  employees,
}: {
  employees: Array<{
    employeeId: string;
    employeeName: string;
    collected: number;
    handedOver: number;
    outstanding: number;
  }>;
}) {
  const { t } = useTranslation("dashboard");

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>{t("sections.cashByEmployee")}</CardTitle>
        <Link
          to="/cash"
          aria-label={t("sections.cashByEmployee")}
          className="flex size-7 items-center justify-center rounded-md text-ink-muted no-underline transition-colors hover:bg-surface-subtle hover:text-accent hover:no-underline"
        >
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </CardHeader>
      {employees.length === 0 ? (
        <p className="p-5 text-sm text-ink-muted">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead className="bg-surface-muted">
              <tr className="border-b border-border text-xs text-ink-muted">
                <th className="px-5 py-2.5 font-medium">{t("cash.employee")}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t("cash.collected")}</th>
                <th className="px-3 py-2.5 text-right font-medium">{t("cash.handedOver")}</th>
                <th className="px-5 py-2.5 text-right font-medium">{t("cash.outstanding")}</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => {
                const hot = emp.outstanding > 0;
                return (
                  <tr
                    key={emp.employeeId}
                    className="border-b border-border/60 transition-colors last:border-0 hover:bg-surface-muted/80"
                  >
                    <td className="px-5 py-3">
                      <Link
                        to="/cash"
                        className="flex items-center gap-2.5 text-ink no-underline hover:no-underline"
                      >
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-surface-muted text-[11px] font-semibold text-ink-secondary">
                          {initials(emp.employeeName)}
                        </span>
                        <span className="truncate font-medium">{emp.employeeName}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <MoneyAmount amount={emp.collected} size="sm" />
                    </td>
                    <td className="px-3 py-3 text-right">
                      <MoneyAmount amount={emp.handedOver} size="sm" />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <span
                        className={cn(
                          "inline-flex rounded-md px-2 py-0.5",
                          hot && "bg-warn-bg ring-1 ring-inset ring-warn-ink/15",
                        )}
                      >
                        <MoneyAmount
                          amount={emp.outstanding}
                          size="sm"
                          majorClassName={hot ? "text-warn-ink" : undefined}
                        />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
