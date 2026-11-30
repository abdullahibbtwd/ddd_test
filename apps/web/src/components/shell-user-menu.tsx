import type { AuthUser } from "@ddcrm/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDown, KeyRound, LogOut } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { authControllerLogout } from "@/api/generated/auth/auth";
import { meQueryOptions } from "@/auth/session";
import { queryClient } from "@/lib/query-client";
import { cn } from "@/lib/utils";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function ShellUserMenu({ user }: { user: AuthUser }) {
  const { t } = useTranslation("auth");
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const triggerId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function logout() {
    setOpen(false);
    try {
      await authControllerLogout();
    } catch {
      // Always clear local session state.
    }
    queryClient.removeQueries({ queryKey: meQueryOptions.queryKey });
    queryClient.clear();
    await navigate({ to: "/login" });
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        id={triggerId}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={user.name}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2 transition-colors",
          "hover:bg-surface-subtle",
          open && "bg-surface-subtle",
        )}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ok-bg text-xs font-semibold text-ok-ink ring-1 ring-inset ring-ok-ink/20">
          {initialsFor(user.name)}
        </span>
        <span className="hidden min-w-0 text-left sm:block">
          <span className="block max-w-[9rem] truncate text-[13px] leading-tight font-semibold text-ink">
            {user.name}
          </span>
          <span className="block truncate text-[11px] leading-tight text-ink-muted">
            {t(`shell.role.${user.role}`)}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "hidden size-3.5 shrink-0 text-ink-muted transition-transform sm:block",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className={cn(
            "absolute top-full right-0 z-50 mt-2 w-52 overflow-hidden rounded-xl border border-border bg-surface p-1",
            "shadow-overlay",
          )}
        >
          <div className="border-b border-border/70 px-2.5 py-2 sm:hidden">
            <p className="truncate text-xs font-semibold text-ink">{user.name}</p>
            <p className="truncate text-[11px] text-ink-muted">{t(`shell.role.${user.role}`)}</p>
          </div>
          <Link
            role="menuitem"
            to="/change-password"
            onClick={() => setOpen(false)}
            className={cn(
              "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-ink no-underline",
              "hover:bg-bg hover:text-ink hover:no-underline",
            )}
          >
            <KeyRound className="size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            {t("shell.changePassword")}
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => void logout()}
            className={cn(
              "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm text-bad-ink",
              "hover:bg-bad-bg",
            )}
          >
            <LogOut className="size-4 shrink-0" aria-hidden="true" />
            {t("shell.logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
