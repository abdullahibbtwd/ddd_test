import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  ME_RETRY_INTERVAL_MS,
  getMeFailureCount,
  isUnauthorizedError,
  meQueryOptions,
  recordMeFailure,
  resetMeFailures,
  subscribeMeFailures,
} from "@/auth/session";
import { queryClient } from "@/lib/query-client";

/** Number of consecutive failed `/me` checks (0 = connection is fine). */
export function useMeFailureCount(): number {
  return useSyncExternalStore(subscribeMeFailures, getMeFailureCount, getMeFailureCount);
}

/**
 * Muted, non-blocking banner shown while `/me` keeps failing with 5xx / network errors.
 * Pure presentation — retrying is done by `useMeConnectionRetry`.
 */
export function ConnectionBanner({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="connection-banner"
      className={
        className ??
        "border-b border-border bg-bg px-4 py-2 text-center text-sm text-ink-muted lg:px-8"
      }
    >
      {t("connection.banner")}
    </div>
  );
}

/** Shows the banner only while there is at least one consecutive failure. */
export function ConnectionBannerGate() {
  const failures = useMeFailureCount();
  return failures > 0 ? <ConnectionBanner /> : null;
}

/** Router pending UI for cold loads: while `/me` is retrying, show the banner instead of a blank page. */
export function ShellPending() {
  const failures = useMeFailureCount();
  if (failures === 0) return null;
  return (
    <div className="flex min-h-svh items-start justify-center bg-bg pt-16">
      <ConnectionBanner className="rounded-lg border border-border bg-surface px-4 py-2 text-sm text-ink-muted" />
    </div>
  );
}

/**
 * While the banner is visible, re-check `/me` every 5s. Success clears the banner; a 401
 * sends the user to /login; other failures keep the user on the page (never locks the app).
 */
export function useMeConnectionRetry(intervalMs: number = ME_RETRY_INTERVAL_MS) {
  const failures = useMeFailureCount();
  const degraded = failures > 0;
  const navigate = useNavigate();
  const href = useRouterState({ select: (s) => s.location.href });

  useEffect(() => {
    if (!degraded) return;
    let cancelled = false;
    const id = setInterval(() => {
      void (async () => {
        try {
          await queryClient.fetchQuery({ ...meQueryOptions, staleTime: 0 });
          if (!cancelled) resetMeFailures();
        } catch (error) {
          if (cancelled) return;
          if (isUnauthorizedError(error)) {
            resetMeFailures();
            queryClient.removeQueries({ queryKey: meQueryOptions.queryKey });
            void navigate({ to: "/login", search: { redirect: href } });
          } else {
            recordMeFailure();
          }
        }
      })();
    }, intervalMs);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [degraded, intervalMs, navigate, href]);
}
