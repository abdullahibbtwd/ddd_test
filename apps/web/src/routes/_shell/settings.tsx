import { Role } from "@ddcrm/shared";
import { createFileRoute, Outlet, redirect, useNavigate, useRouterState } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Can } from "@/auth/ability";
import { PageHeader } from "@/components/page-header";
import {
  SETTINGS_TAB_ICONS,
  type SettingsTabId,
} from "@/components/settings-chrome";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_shell/settings")({
  beforeLoad: ({ context, location }) => {
    if (location.pathname === "/settings" || location.pathname === "/settings/") {
      throw redirect({
        to: context.user.role === Role.OFFICE ? "/settings/mypos" : "/settings/users",
      });
    }
  },
  component: SettingsLayout,
});

function SettingsLayout() {
  const { t: tAudit } = useTranslation("audit");
  const { t: tUsers } = useTranslation("users");
  const { t: tAreas } = useTranslation("areas");
  const { t: tSites } = useTranslation("sites");
  const { t: tCompany } = useTranslation("company");
  const { t: tNotifications } = useTranslation("notifications");
  const { t: tImport } = useTranslation("import");
  const { t: tPayments } = useTranslation("payments");
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  const tab: SettingsTabId = pathname.includes("/settings/areas")
    ? "areas"
    : pathname.includes("/settings/site-types")
      ? "site-types"
      : pathname.includes("/settings/company")
        ? "company"
        : pathname.includes("/settings/notifications")
          ? "notifications"
          : pathname.includes("/settings/audit")
            ? "audit"
            : pathname.includes("/settings/import")
              ? "import"
              : pathname.includes("/settings/mypos")
                ? "mypos"
                : "users";

  const description =
    tab === "users"
      ? tUsers("description")
      : tab === "areas"
        ? tAreas("description")
        : tab === "site-types"
          ? tSites("types.description")
          : tab === "company"
            ? tCompany("description")
            : tab === "notifications"
              ? tNotifications("settings.description")
              : tab === "import"
                ? tImport("description")
                : tab === "mypos"
                  ? tPayments("terminals.description")
                  : tAudit("description");

  return (
    <div className="space-y-5">
      <PageHeader title={tAudit("title")} description={description} />

      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (value === "users") void navigate({ to: "/settings/users" });
          else if (value === "areas") void navigate({ to: "/settings/areas" });
          else if (value === "site-types") void navigate({ to: "/settings/site-types" });
          else if (value === "company") void navigate({ to: "/settings/company" });
          else if (value === "notifications") void navigate({ to: "/settings/notifications" });
          else if (value === "audit") void navigate({ to: "/settings/audit" });
          else if (value === "import") void navigate({ to: "/settings/import" });
          else if (value === "mypos") void navigate({ to: "/settings/mypos" });
        }}
      >
        <TabsList
          className={cn(
            "h-auto w-full flex-wrap justify-start gap-1 overflow-x-auto border-0 bg-[#F1F5F9] p-1 sm:w-auto sm:flex-nowrap",
            "rounded-xl",
          )}
        >
          <Can I="manage" a="User">
            <SettingsTabTrigger value="users" label={tUsers("tab")} />
          </Can>
          <Can I="manage" a="Area">
            <SettingsTabTrigger value="areas" label={tAreas("tab")} />
          </Can>
          <Can I="manage" a="SiteType">
            <SettingsTabTrigger value="site-types" label={tSites("tab")} />
          </Can>
          <Can I="manage" a="CompanyProfile">
            <SettingsTabTrigger value="company" label={tCompany("tab")} />
          </Can>
          <Can I="manage" a="Notification">
            <SettingsTabTrigger
              value="notifications"
              label={tNotifications("settings.tab")}
            />
          </Can>
          <Can I="read" a="AuditLog">
            <SettingsTabTrigger value="audit" label={tAudit("tab")} />
          </Can>
          <Can I="manage" a="Setting">
            <SettingsTabTrigger value="import" label={tImport("tab")} />
          </Can>
          <Can I="manage" a="Payment">
            <SettingsTabTrigger value="mypos" label={tPayments("terminals.tab")} />
          </Can>
        </TabsList>
      </Tabs>

      <div>
        <Outlet />
      </div>
    </div>
  );
}

function SettingsTabTrigger({ value, label }: { value: SettingsTabId; label: string }) {
  const Icon = SETTINGS_TAB_ICONS[value];
  return (
    <TabsTrigger
      value={value}
      className={cn(
        "h-9 gap-2 rounded-lg border-0 border-b-0 px-3.5 text-sm font-medium text-[#64748B]",
        "hover:text-[#0F172A]",
        "data-[state=active]:border-transparent data-[state=active]:bg-[#ffffff]",
        "data-[state=active]:text-[#0F172A] data-[state=active]:shadow-[0_1px_2px_rgb(15_23_42/0.08)]",
      )}
    >
      <Icon className="size-4 shrink-0 opacity-80" aria-hidden="true" />
      {label}
    </TabsTrigger>
  );
}
