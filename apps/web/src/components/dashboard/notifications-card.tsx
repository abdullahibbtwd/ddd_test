import {
  NotificationKind,
  buildBodyParams,
  type NotificationItem,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  getNotificationsControllerMeQueryKey,
  useNotificationsControllerMe,
  useNotificationsControllerRead,
} from "@/api/generated/notifications/notifications";
import { formatRelativeBg, notificationCopy } from "@/lib/relative-time";

/**
 * Dashboard "Известия" card — same data source as the bell
 * (`GET /api/notifications/me?unreadOnly=true&pageSize=5`). Static load (no
 * dedicated poll); relies on query cache + bell invalidation.
 */
export function DashboardNotificationsCard() {
  const { t } = useTranslation("dashboard");
  const { t: tn } = useTranslation("notifications");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useNotificationsControllerMe({
    unreadOnly: true,
    page: 1,
    pageSize: 5,
  });
  const read = useNotificationsControllerRead();
  const items = (query.data?.data.items ?? []) as NotificationItem[];
  const loading = query.isLoading;

  async function openItem(item: NotificationItem) {
    await read.mutateAsync({ id: item.id });
    await queryClient.invalidateQueries({
      queryKey: getNotificationsControllerMeQueryKey(),
    });
    const params = buildBodyParams(item);
    if (item.kind === NotificationKind.CERTIFICATE_EXPIRING) {
      await navigate({
        to: "/certificates",
        search: {
          employeeId: typeof params.employeeId === "string" ? params.employeeId : undefined,
          siteId: typeof params.siteId === "string" ? params.siteId : undefined,
          status: undefined,
          expiringWithin: undefined,
        },
      });
      return;
    }
    if (item.kind === NotificationKind.AGREEMENT_EXPIRING) {
      await navigate({
        to: "/agreements",
        search: { agreementId: item.entityId },
      });
      return;
    }
    if (item.kind === NotificationKind.FOOD_SCHEDULE_DUE) {
      await navigate({ to: "/food" });
      return;
    }
    await navigate({ to: "/invoices/$id", params: { id: item.entityId } });
  }

  return (
    <section
      className="rounded-xl border border-border/70 bg-surface-muted/60 p-4"
      data-testid="dashboard-notifications-card"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="type-section">{t("notificationsCard.title")}</h2>
        <Link
          to="/notifications"
          className="text-xs font-medium text-brand no-underline hover:underline"
          data-testid="dashboard-notifications-view-all"
        >
          {t("notificationsCard.viewAll")}
        </Link>
      </div>

      {loading ? (
        <p className="text-sm text-ink-muted" data-testid="dashboard-notifications-loading">
          {t("notificationsCard.loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-ink-muted" data-testid="dashboard-notifications-empty">
          {t("notificationsCard.empty")}
        </p>
      ) : (
        <ul className="divide-y divide-border/70" data-testid="dashboard-notifications-list">
          {items.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex w-full min-h-11 items-center justify-between gap-3 py-2.5 text-left text-sm text-ink hover:bg-surface/80"
                data-testid={`dashboard-notification-${item.id}`}
                onClick={() => void openItem(item)}
              >
                <span className="min-w-0 flex-1 truncate">
                  {notificationCopy(tn, item.titleI18nKey)}
                </span>
                <span className="shrink-0 text-xs text-ink-muted">
                  {formatRelativeBg(item.createdAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
