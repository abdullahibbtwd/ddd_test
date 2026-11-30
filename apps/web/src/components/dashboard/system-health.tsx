import { useTranslation } from "react-i18next";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRelativeBg } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

type Check = { key: string; label: string; up: boolean };

export function SystemHealthPanel({
  checks,
  checkedAt,
}: {
  checks: Check[];
  checkedAt?: string | null;
}) {
  const { t } = useTranslation("dashboard");

  return (
    <Card className="h-fit">
      <CardHeader>
        <CardTitle>{t("sections.systemHealth")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {checks.map((check) => (
            <li
              key={check.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-surface-muted px-3 py-2"
            >
              <span className="flex items-center gap-2.5 text-sm font-medium text-ink-secondary">
                <span
                  className={cn(
                    "size-2 rounded-full",
                    check.up
                      ? "bg-[#10B981] shadow-[0_0_0_3px_rgb(16_185_129/0.18)]"
                      : "bg-bad-ink",
                  )}
                  aria-hidden="true"
                />
                {check.label}
              </span>
              <StatusBadge variant={check.up ? "ok" : "bad"}>
                {check.up ? t("health.ok") : t("health.down")}
              </StatusBadge>
            </li>
          ))}
        </ul>
        {checkedAt ? (
          <p className="mt-4 border-t border-border/60 pt-3 text-xs text-ink-faint">
            {t("health.lastChecked", { time: formatRelativeBg(checkedAt) })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
