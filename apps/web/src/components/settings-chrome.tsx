import {
  Bell,
  Building2,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  MapPinned,
  Tags,
  Users,
} from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

export const SETTINGS_TAB_ICONS = {
  users: Users,
  areas: MapPinned,
  "site-types": Tags,
  company: Building2,
  notifications: Bell,
  audit: ClipboardList,
  import: FileSpreadsheet,
  mypos: CreditCard,
} as const;

export type SettingsTabId = keyof typeof SETTINGS_TAB_ICONS;

/** Soft status pill matching Clients / Products. */
export function ActiveStatusPill({
  active,
  activeLabel,
  inactiveLabel,
  className,
}: {
  active: boolean;
  activeLabel: string;
  inactiveLabel: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        active
          ? "bg-ok-bg text-ok-ink ring-ok-ink/15"
          : "bg-neutral-bg text-neutral-ink ring-neutral-ink/15",
        className,
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current opacity-80" aria-hidden="true" />
      {active ? activeLabel : inactiveLabel}
    </span>
  );
}

const ROLE_PILL: Record<string, string> = {
  ADMIN: "bg-[#EEF2FF] text-[#4338CA] ring-[#4338CA]/15",
  OFFICE: "bg-ok-bg text-ok-ink ring-ok-ink/15",
  FIELD: "bg-[#FFF7ED] text-[#C2410C] ring-[#C2410C]/15",
};

export function RolePill({
  role,
  children,
  className,
}: {
  role: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        ROLE_PILL[role] ?? "bg-neutral-bg text-neutral-ink ring-neutral-ink/15",
        className,
      )}
    >
      {children}
    </span>
  );
}

const ACTION_PILL: Record<string, string> = {
  CREATE: "bg-ok-bg text-ok-ink ring-ok-ink/15",
  UPDATE: "bg-[#EEF2FF] text-[#4338CA] ring-[#4338CA]/15",
  DELETE: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  LOGIN_SUCCESS: "bg-ok-bg text-ok-ink ring-ok-ink/15",
  LOGIN_FAILED: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  LOGOUT: "bg-neutral-bg text-neutral-ink ring-neutral-ink/15",
  PASSWORD_CHANGED: "bg-[#FFF7ED] text-[#C2410C] ring-[#C2410C]/15",
  PASSWORD_RESET_BY_ADMIN: "bg-[#FFF7ED] text-[#C2410C] ring-[#C2410C]/15",
  ACCOUNT_LOCKED: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  REFRESH_REUSE_DETECTED: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  READ_PII: "bg-warn-bg text-warn-ink ring-warn-ink/15",
  ERASED: "bg-bad-bg text-bad-ink ring-bad-ink/15",
  EXPORT: "bg-[#EEF2FF] text-[#4338CA] ring-[#4338CA]/15",
};

export function AuditActionPill({
  action,
  children,
  className,
}: {
  action: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        ACTION_PILL[action] ?? "bg-neutral-bg text-neutral-ink ring-neutral-ink/15",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Dashed empty panel used across settings lists. */
export function SettingsEmptyPanel({
  children,
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E2E8F0] bg-[#ffffff] px-6 py-16 text-center shadow-[0_1px_2px_rgb(15_23_42/0.04)]",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SettingsLoadingRows({ label }: { label: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8F0]/90 bg-[#ffffff] shadow-[0_1px_2px_rgb(15_23_42/0.04)]">
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
        <div className="h-3 w-24 animate-pulse rounded bg-[#E2E8F0]" />
      </div>
      <div className="space-y-3 p-4" aria-busy="true" aria-label={label}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-[#F1F5F9]" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3 w-2/5 animate-pulse rounded bg-[#F1F5F9]" />
              <div className="h-2.5 w-1/4 animate-pulse rounded bg-[#F8FAFC]" />
            </div>
            <div className="h-5 w-16 animate-pulse rounded-full bg-[#F1F5F9]" />
          </div>
        ))}
      </div>
    </div>
  );
}
