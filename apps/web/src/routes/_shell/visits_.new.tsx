import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, MapPinned } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSitesControllerList } from "@/api/generated/sites/sites";
import { PageHeader } from "@/components/page-header";
import { SearchSelect, type SearchSelectOption } from "@/components/search-select";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PendingVisitView } from "@/offline/pending-visit-view";
import { VisitForm } from "./-visit-form";

type NewVisitSearch = {
  siteId: string;
  /** Queue id of a visit recorded offline (Task 34). */
  pending?: string;
};

export const Route = createFileRoute("/_shell/visits_/new")({
  validateSearch: (search: Record<string, unknown>): NewVisitSearch => ({
    siteId: typeof search.siteId === "string" ? search.siteId : "",
    ...(typeof search.pending === "string" && search.pending !== ""
      ? { pending: search.pending }
      : {}),
  }),
  component: NewVisitPage,
});

function PickSiteForVisit() {
  const { t } = useTranslation("visits");
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const sitesQuery = useSitesControllerList({
    page: 1,
    pageSize: 20,
    status: "ACTIVE",
    search: search.trim() || undefined,
  });

  const options: SearchSelectOption[] = useMemo(
    () =>
      (sitesQuery.data?.data.items ?? []).map((s) => ({
        id: s.id,
        label: s.name,
        sublabel: `${s.client.name} · ${s.address}`,
      })),
    [sitesQuery.data],
  );

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader
        title={t("createTitle")}
        actions={
          <Button variant="secondary" onClick={() => void navigate({ to: "/sites" })}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            {t("back")}
          </Button>
        }
      />
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent-tint text-accent">
              <MapPinned className="size-4" aria-hidden="true" />
            </span>
            <div>
              <CardTitle>{t("sections.selectSite")}</CardTitle>
              <CardDescription>{t("sections.selectSiteHint")}</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <SearchSelect
            value={null}
            onChange={(id) => {
              if (id) {
                void navigate({ to: "/visits/new", search: { siteId: id } });
              }
            }}
            onSearch={setSearch}
            options={options}
            loading={sitesQuery.isLoading}
            placeholder={t("sitePicker.placeholder")}
            emptyMessage={t("sitePicker.empty")}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function NewVisitPage() {
  const { siteId, pending } = Route.useSearch();
  if (pending) {
    return <PendingVisitView id={pending} />;
  }
  if (!siteId) {
    return <PickSiteForVisit />;
  }
  return <VisitForm mode="create" siteId={siteId} />;
}
