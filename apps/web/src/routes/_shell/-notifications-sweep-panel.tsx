import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  runNotificationSweep,
  type NotificationSweepResult,
} from "@/api/notifications-sweep";
import { isApiRequestError } from "@/api/mutator";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { translateApiError } from "@/lib/error-message";

/** Settings → Известия: shows the daily schedule and lets an ADMIN run the sweep now. */
export function NotificationSweepPanel() {
  const { t } = useTranslation("notifications");
  const { t: te } = useTranslation("errors");
  const [result, setResult] = useState<NotificationSweepResult | null>(null);
  // Parking 2: «Без имейли» — create the notifications but send no e-mails.
  const [noEmail, setNoEmail] = useState(false);

  const sweep = useMutation({
    mutationFn: async () => (await runNotificationSweep({ noEmail })).data,
    onSuccess: (data) => setResult(data),
    onError: (error) => {
      if (isApiRequestError(error)) toast.error(translateApiError(te, error.code));
      else toast.error(te("unknown"));
    },
  });

  const byKind = Object.entries(result?.byKind ?? {});

  return (
    <div
      className="max-w-2xl space-y-5 rounded-xl border border-[#E2E8F0] bg-[#ffffff] p-5 shadow-[0_1px_2px_rgb(15_23_42/0.04)]"
      data-testid="notifications-sweep-panel"
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-ink">{t("settings.scheduleTitle")}</h2>
        <p className="text-sm text-ink" data-testid="notifications-sweep-schedule">
          {t("settings.schedule")}
        </p>
        <p className="text-sm text-ink-muted">{t("settings.hint")}</p>
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id="notifications-sweep-no-email"
          checked={noEmail}
          onCheckedChange={(v) => setNoEmail(v === true)}
          data-testid="notifications-sweep-no-email"
        />
        <Label htmlFor="notifications-sweep-no-email" className="cursor-pointer text-sm">
          {t("settings.noEmail")}
        </Label>
      </div>

      <Button
        type="button"
        variant="primary"
        disabled={sweep.isPending}
        onClick={() => sweep.mutate()}
        data-testid="notifications-sweep-run"
      >
        {sweep.isPending ? t("settings.running") : t("settings.runNow")}
      </Button>

      {result ? (
        <div className="space-y-2 text-sm" role="status" data-testid="notifications-sweep-result">
          <p className="font-medium text-ink">{t("settings.resultTitle")}</p>
          <p data-testid="notifications-sweep-created">
            {t("settings.created", { count: result.created })}
          </p>
          {byKind.length > 0 ? (
            <ul className="space-y-0.5 text-ink-muted" data-testid="notifications-sweep-by-kind">
              {byKind.map(([kind, count]) => (
                <li key={kind}>
                  {t(`kinds.${kind}.title`, { defaultValue: kind })}
                  {t("settings.kindSep")}
                  {count}
                </li>
              ))}
            </ul>
          ) : null}
          <p data-testid="notifications-sweep-emails">
            {t("settings.emails", { count: result.emails })}
          </p>
        </div>
      ) : null}
    </div>
  );
}
