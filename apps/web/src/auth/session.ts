import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import type { AuthUser } from "@ddcrm/shared";
import {
  authControllerMe,
  getAuthControllerMeQueryKey,
} from "@/api/generated/auth/auth";
import { isApiRequestError } from "@/api/mutator";

export const meQueryOptions = queryOptions({
  queryKey: getAuthControllerMeQueryKey(),
  queryFn: async (): Promise<AuthUser> => {
    const result = await authControllerMe();
    return result.data.user as AuthUser;
  },
  retry: false,
  staleTime: 30_000,
});

export function useMe(enabled = true) {
  return useQuery({ ...meQueryOptions, enabled });
}

/** How often the shell retries `/me` while the API is unreachable (T23-E2E-AUTH-ME-502). */
export const ME_RETRY_INTERVAL_MS = 5_000;
/** After this many consecutive transient failures we stop holding the user on the page. */
export const ME_MAX_CONSECUTIVE_FAILURES = 3;

/** True only for a definitive "not signed in" answer. 5xx / network (status 0) are transient. */
export function isUnauthorizedError(error: unknown): boolean {
  return isApiRequestError(error) && error.status === 401;
}

// --- consecutive /me failure counter (external store, read by the connection banner) ---

let consecutiveFailures = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function getMeFailureCount(): number {
  return consecutiveFailures;
}

export function subscribeMeFailures(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordMeFailure(): number {
  consecutiveFailures += 1;
  emit();
  return consecutiveFailures;
}

export function resetMeFailures(): void {
  if (consecutiveFailures === 0) return;
  consecutiveFailures = 0;
  emit();
}

export type ShellUserResult =
  | { status: "ok"; user: AuthUser; stale: boolean }
  | { status: "unauthenticated" }
  /** No cached user and the API stayed down for `ME_MAX_CONSECUTIVE_FAILURES` attempts. */
  | { status: "unavailable" };

export type LoadShellUserOptions = {
  retryIntervalMs?: number;
  maxFailures?: number;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Resolves the signed-in user for the app shell.
 *
 * - 401 → `unauthenticated` (caller redirects to /login).
 * - 5xx / network with a cached user → keep that user (`stale: true`); the shell shows a banner
 *   and retries in the background, so authenticated navigations never soft-lock.
 * - 5xx / network without a cached user (cold load) → retry every 5s; after 3 consecutive
 *   failures return `unavailable` so the caller can let the user leave (→ /login).
 */
export async function loadShellUser(
  client: QueryClient,
  options: LoadShellUserOptions = {},
): Promise<ShellUserResult> {
  const interval = options.retryIntervalMs ?? ME_RETRY_INTERVAL_MS;
  const maxFailures = options.maxFailures ?? ME_MAX_CONSECUTIVE_FAILURES;
  const sleep = options.sleep ?? defaultSleep;

  for (;;) {
    try {
      const user = await client.fetchQuery(meQueryOptions);
      resetMeFailures();
      return { status: "ok", user, stale: false };
    } catch (error) {
      if (isUnauthorizedError(error)) {
        resetMeFailures();
        client.removeQueries({ queryKey: meQueryOptions.queryKey });
        return { status: "unauthenticated" };
      }
      const failures = recordMeFailure();
      const cached = client.getQueryData<AuthUser>(meQueryOptions.queryKey);
      if (cached) return { status: "ok", user: cached, stale: true };
      if (failures >= maxFailures) return { status: "unavailable" };
      await sleep(interval);
    }
  }
}
