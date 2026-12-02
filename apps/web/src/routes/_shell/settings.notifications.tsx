import { createFileRoute } from "@tanstack/react-router";
import { NotificationSweepPanel } from "./-notifications-sweep-panel";

export const Route = createFileRoute("/_shell/settings/notifications")({
  component: NotificationSweepPanel,
});
