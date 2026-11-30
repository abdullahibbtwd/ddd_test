import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRelativeBg } from "@/lib/relative-time";
import { cn } from "@/lib/utils";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function AuditFeed({
  items,
}: {
  items: Array<{
    id: string;
    occurredAt: string;
    actorName: string | null;
    actorLabel: string | null;
    action: string;
    entityType: string;
  }>;
}) {
  const { t } = useTranslation("dashboard");
  const { t: ta } = useTranslation("audit");

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sections.recentActivity")}</CardTitle>
        <Link
          to="/settings/audit"
          aria-label={t("sections.recentActivity")}
          className="flex size-7 items-center justify-center rounded-md text-ink-muted no-underline transition-colors hover:bg-surface-subtle hover:text-accent hover:no-underline"
        >
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </CardHeader>

      <CardContent>
        {items.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("audit.empty")}</p>
        ) : (
          <ol className="relative space-y-0">
            {items.map((item, index) => {
              const name = item.actorName ?? item.actorLabel ?? t("audit.system");
              const actionLabel =
                ta(`actions.${item.action}` as "actions.CREATE", {
                  defaultValue: item.action,
                }) || item.action;
              const entityLabel =
                ta(`entityTypes.${item.entityType}` as "entityTypes.Client", {
                  defaultValue: item.entityType,
                }) || item.entityType;

              return (
                <li
                  key={item.id}
                  className={cn(
                    "relative flex gap-3 pb-4 pl-0.5 last:pb-0",
                    index !== items.length - 1 &&
                      "after:absolute after:top-8 after:bottom-0 after:left-[15px] after:w-px after:bg-border",
                  )}
                >
                  <span className="relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-[10px] font-semibold text-accent">
                    {initials(name)}
                  </span>
                  <div
                    className={cn(
                      "min-w-0 flex-1",
                      index !== items.length - 1 && "border-b border-border/60 pb-4",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm text-ink">
                        <span className="font-medium">{name}</span>
                        {" · "}
                        <span className="text-ink-secondary">{actionLabel}</span>
                        {" · "}
                        <span className="text-ink-muted">{entityLabel}</span>
                      </p>
                      <time className="shrink-0 font-mono text-[11px] text-ink-faint">
                        {formatRelativeBg(item.occurredAt)}
                      </time>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
