import { createFileRoute } from "@tanstack/react-router";
import { HelpPage } from "./-help-page";

export const Route = createFileRoute("/_shell/help")({
  component: HelpPage,
});
