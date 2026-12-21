import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { loadShellUser } from "@/auth/session";
import { canAccessPath, homePathForRole } from "@/config/nav";
import { queryClient } from "@/lib/query-client";
import { useAutoSync } from "@/offline/use-auto-sync";
import {
  ConnectionBannerGate,
  ShellPending,
  useMeConnectionRetry,
} from "./-shell-connection";

export const Route = createFileRoute("/_shell")({
  beforeLoad: async ({ location }) => {
    // Only a definitive 401 sends the user to /login. 5xx / network errors keep the cached
    // user (banner + background retry) so a flaky /me never soft-locks an authenticated session.
    const session = await loadShellUser(queryClient);
    if (session.status !== "ok") {
      throw redirect({
        to: "/login",
        search: { redirect: location.href },
      });
    }
    const { user } = session;

    if (user.mustChangePassword) {
      throw redirect({ to: "/change-password" });
    }

    const path = location.pathname;
    if (!canAccessPath(user.role, path)) {
      throw redirect({ to: homePathForRole(user.role) });
    }

    return { user };
  },
  pendingMs: 0,
  pendingMinMs: 0,
  pendingComponent: ShellPending,
  component: ShellLayout,
});

function ShellLayout() {
  const { user } = Route.useRouteContext();
  useMeConnectionRetry();
  useAutoSync(user.id);
  return (
    <AppShell banner={<ConnectionBannerGate />}>
      <Outlet />
    </AppShell>
  );
}
