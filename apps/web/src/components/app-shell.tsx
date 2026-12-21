import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Link, useNavigate, useRouteContext, useRouterState } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, CircleHelp, Menu, Search, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AbilityProvider } from "@/auth/ability";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NavList } from "@/components/nav-list";
import { NotificationBell } from "@/components/notification-bell";
import { ShellUserMenu } from "@/components/shell-user-menu";
import { SyncStatus } from "@/offline/sync-status";
import { Button } from "@/components/ui/button";
import { homePathForRole, matchNavItem, navItemsForRole } from "@/config/nav";
import { cn } from "@/lib/utils";

function BrandIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 3.5c3.2 1.1 5.8 3.9 6.4 7.4.5 3.1-.6 6-3.1 7.9-1.4 1.1-3.1 1.7-4.8 1.7-.5 0-1-.1-1.5-.2 2.1-1.1 3.5-3.3 3.5-5.8 0-3.4-2.5-6.2-5.8-6.7C8.2 5.1 10.1 3.9 12 3.5Z"
        fill="currentColor"
        opacity="0.35"
      />
      <path
        d="M7.2 12.2 10 15l6.2-7"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BrandMark({
  home,
  onNavigate,
}: {
  home: "/";
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to={home}
      onClick={onNavigate}
      className="flex items-center gap-2.5 text-[#ffffff] no-underline hover:text-[#ffffff] hover:no-underline"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[rgb(255_255_255/0.12)] text-[#A7D4C0] ring-1 ring-inset ring-[rgb(255_255_255/0.14)]">
        <BrandIcon className="size-[18px]" />
      </span>
      <span className="min-w-0">
        <span className="font-brand block text-[15px] leading-tight font-extrabold tracking-[0.03em]">
          {t("app.name")}
        </span>
        <span className="mt-0.5 block truncate text-[11px] leading-tight text-[rgb(167_243_208/0.68)]">
          {t("app.tagline")}
        </span>
      </span>
    </Link>
  );
}

function SidebarPanel({
  home,
  role,
  onNavigate,
  className,
}: {
  home: "/";
  role: Parameters<typeof NavList>[0]["role"];
  onNavigate?: () => void;
  className?: string;
}) {
  return (
    <div className={cn("flex h-full flex-col", className)}>
      <div className="border-b border-[rgb(255_255_255/0.1)] px-5 py-4">
        <BrandMark home={home} onNavigate={onNavigate} />
      </div>
      <NavList
        role={role}
        variant="sidebar"
        onNavigate={onNavigate}
        className="flex-1 overflow-y-auto px-3 py-4"
      />
    </div>
  );
}

function QuickJumpDialog({
  open,
  onOpenChange,
  role,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: Parameters<typeof NavList>[0]["role"];
}) {
  const { t } = useTranslation("nav");
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const items = navItemsForRole(role);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => t(item.key).toLowerCase().includes(q));
  }, [items, query, t]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  function selectPath(path: (typeof items)[number]["path"]) {
    onOpenChange(false);
    void navigate({ to: path });
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/35 backdrop-blur-[2px] data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={cn(
            "fixed top-[18%] left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 overflow-hidden",
            "rounded-xl border border-border bg-surface shadow-overlay",
          )}
        >
          <DialogPrimitive.Title className="sr-only">
            {t("quickJump.placeholder")}
          </DialogPrimitive.Title>
          <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
            <Search className="size-4 shrink-0 text-ink-faint" aria-hidden="true" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && filtered[0]) {
                  e.preventDefault();
                  selectPath(filtered[0].path);
                }
              }}
              placeholder={t("quickJump.placeholder")}
              className="h-7 w-full bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
            />
            <kbd className="hidden rounded border border-border bg-bg px-1.5 py-0.5 font-mono text-[10px] text-ink-muted sm:inline-block">
              {t("quickJump.esc")}
            </kbd>
          </div>
          <ul className="max-h-72 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-ink-muted">
                {t("quickJump.empty")}
              </li>
            ) : (
              filtered.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      onClick={() => selectPath(item.path)}
                      className="group flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-bg"
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="size-4 text-ink-muted group-hover:text-accent" aria-hidden="true" />
                        <span className="font-medium">{t(item.key)}</span>
                      </span>
                      <span className="flex items-center gap-1.5 text-xs text-ink-faint">
                        <span>{t(`groups.${item.group}`)}</span>
                        <ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function AppShell({
  children,
  banner,
}: {
  children: ReactNode;
  /** Optional strip rendered directly under the header (e.g. connection status). */
  banner?: ReactNode;
}) {
  const { t } = useTranslation();
  const { t: tn } = useTranslation("nav");
  const { user } = useRouteContext({ from: "/_shell" });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [menuOpen, setMenuOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const home = homePathForRole(user.role);
  const activeNav = matchNavItem(pathname);
  const ActiveIcon = activeNav?.icon;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuickOpen((v) => !v);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <AbilityProvider user={user}>
      <div className="flex min-h-svh bg-bg">
        <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r border-sidebar-border bg-sidebar lg:flex lg:flex-col">
          <SidebarPanel home={home} role={user.role} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border/80 bg-surface/90 px-4 backdrop-blur-md lg:px-8">
            <Button
              variant="ghost"
              size="icon"
              className="-ml-1 lg:hidden"
              aria-label={t("actions.openMenu")}
              onClick={() => setMenuOpen(true)}
            >
              <Menu />
            </Button>

            {activeNav ? (
              <div className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
                {ActiveIcon ? (
                  <span className="flex size-7 items-center justify-center rounded-md bg-accent-tint text-accent">
                    <ActiveIcon className="size-3.5" aria-hidden="true" />
                  </span>
                ) : null}
                <span className="text-xs font-medium text-ink-muted">
                  {tn(`groups.${activeNav.group}`)}
                </span>
                <ChevronRight className="size-3.5 text-ink-faint" aria-hidden="true" />
                <span className="truncate font-semibold text-ink">
                  {tn(activeNav.key)}
                </span>
              </div>
            ) : null}

            <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setQuickOpen(true)}
                className="hidden h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-bg/80 px-2.5 text-xs text-ink-muted transition-colors hover:border-ink-faint/60 hover:bg-surface hover:text-ink md:inline-flex"
              >
                <Search className="size-3.5 text-ink-faint" aria-hidden="true" />
                <span>{tn("quickJump.trigger")}</span>
                <kbd className="ml-2 rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                  {tn("quickJump.shortcut")}
                </kbd>
              </button>

              <SyncStatus />
              <NotificationBell />
              <Button asChild variant="ghost" size="icon" aria-label={tn("help")}>
                <Link to="/help" data-testid="nav-help">
                  <CircleHelp aria-hidden="true" />
                </Link>
              </Button>
              <LanguageSwitcher
                id="language-switcher-navbar"
                variant="navbar"
              />
              <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden="true" />
              <ShellUserMenu user={user} />
            </div>
          </header>

          {banner}

          <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </div>

        <QuickJumpDialog open={quickOpen} onOpenChange={setQuickOpen} role={user.role} />

        <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay
              className={cn(
                "fixed inset-0 z-40 bg-[rgb(0_0_0/0.5)] backdrop-blur-[2px]",
                "data-[state=open]:animate-overlay-in data-[state=closed]:animate-overlay-out",
              )}
            />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              className={cn(
                "fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-sidebar",
                "data-[state=open]:animate-drawer-left-in data-[state=closed]:animate-drawer-left-out",
              )}
            >
              <DialogPrimitive.Title className="sr-only">{t("app.name")}</DialogPrimitive.Title>
              <div className="relative flex h-full flex-col">
                <DialogPrimitive.Close asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("actions.closeMenu")}
                    className="absolute top-3.5 right-3 z-10 text-[#ffffff] hover:bg-[rgb(255_255_255/0.1)] hover:text-[#ffffff]"
                  >
                    <X />
                  </Button>
                </DialogPrimitive.Close>
                <SidebarPanel
                  home={home}
                  role={user.role}
                  onNavigate={() => setMenuOpen(false)}
                  className="pr-10"
                />
              </div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      </div>
    </AbilityProvider>
  );
}
