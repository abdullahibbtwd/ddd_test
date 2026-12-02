import {
  EmployeeRoleOnVisit,
  Role,
  ServiceType,
  VisitStatus,
  type ServiceType as ServiceTypeT,
  type VisitItem,
} from "@ddcrm/shared";
import { Link, createFileRoute, useNavigate, useRouteContext } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAreasControllerList } from "@/api/generated/areas/areas";
import { useUsersControllerList } from "@/api/generated/users/users";
import { useVisitsControllerList } from "@/api/generated/visits/visits";
import { EmptyState } from "@/components/empty-state";
import { FilterBar } from "@/components/filter-bar";
import {
  listFilterControlClass,
  MobileListCard,
  ResponsiveList,
} from "@/components/list-chrome";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;
const ALL = "__all__";

type VisitsSearch = {
  from?: string;
  to?: string;
  areaId?: string;
  employeeId?: string;
  treatmentType?: ServiceTypeT;
  status?: "ACTIVE" | "CANCELLED";
  page?: number;
};

const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

/**
 * Task 24 (D23): global visit list. Create stays on `/visits/new`, the schedule
 * stays on `/month`. Row click opens `/visits/:id/edit`.
 */
export const Route = createFileRoute("/_shell/visits")({
  validateSearch: (search: Record<string, unknown>): VisitsSearch => ({
    from: str(search.from),
    to: str(search.to),
    areaId: str(search.areaId),
    employeeId: str(search.employeeId),
    treatmentType: Object.values(ServiceType).includes(search.treatmentType as ServiceTypeT)
      ? (search.treatmentType as ServiceTypeT)
      : undefined,
    status:
      search.status === "ACTIVE" || search.status === "CANCELLED" ? search.status : undefined,
    page: typeof search.page === "number" && search.page > 1 ? search.page : undefined,
  }),
  component: VisitsPage,
});

function VisitsPage() {
  const { t } = useTranslation("visits");
  const { user } = useRouteContext({ from: "/_shell" });
  const navigate = useNavigate({ from: "/visits" });
  const search = Route.useSearch();

  const isField = user.role === Role.FIELD;
  const showEmployee = !isField;
  const page = search.page ?? 1;

  const params = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      ...(search.from ? { from: search.from } : {}),
      ...(search.to ? { to: search.to } : {}),
      ...(search.areaId ? { areaId: search.areaId } : {}),
      ...(search.employeeId ? { employeeId: search.employeeId } : {}),
      ...(search.treatmentType ? { treatmentType: search.treatmentType } : {}),
      ...(search.status ? { status: search.status } : {}),
    }),
    [page, search],
  );

  const listQuery = useVisitsControllerList(params);
  const items = (listQuery.data?.data.items ?? []) as VisitItem[];
  const total = listQuery.data?.data.total ?? 0;

  const areasQuery = useAreasControllerList({ pageSize: 100 }, { query: { enabled: !isField } });
  const usersQuery = useUsersControllerList(
    { pageSize: 100, isActive: true },
    { query: { enabled: showEmployee } },
  );
  const areas = areasQuery.data?.data.items ?? [];
  const employees = (usersQuery.data?.data.items ?? []).filter(
    (u) => u.role === Role.FIELD || u.role === Role.OFFICE,
  );

  function patch(next: Partial<VisitsSearch>) {
    void navigate({ search: (prev) => ({ ...prev, ...next, page: next.page }) });
  }

  function openVisit(id: string) {
    void navigate({ to: "/visits/$id/edit", params: { id } });
  }

  function employeesLabel(v: VisitItem): string {
    const lead = v.employees.find((e) => e.role === EmployeeRoleOnVisit.LEAD);
    const rest = v.employees.filter((e) => e.role !== EmployeeRoleOnVisit.LEAD);
    return [lead, ...rest]
      .filter((e): e is NonNullable<typeof e> => Boolean(e))
      .map((e) => e.fullName)
      .join(", ");
  }

  function statusBadge(v: VisitItem) {
    const cancelled = v.status === VisitStatus.CANCELLED;
    return (
      <StatusBadge variant={cancelled ? "bad" : "ok"} data-testid="visit-row-status">
        {t(`status.${v.status}`)}
      </StatusBadge>
    );
  }

  return (
    <div data-testid="visits-page">
      <PageHeader
        title={t("title")}
        description={t("list.description")}
        actions={
          <Button asChild>
            <Link to="/visits/new" search={{ siteId: "" }}>
              {t("new")}
            </Link>
          </Button>
        }
      />

      <FilterBar className="flex-wrap" data-testid="visits-filters">
        <DateInput
          aria-label={t("list.filters.from")}
          value={search.from ?? ""}
          onChange={(v) => patch({ from: v || undefined })}
          className="w-full sm:w-40"
          data-testid="visits-filter-from"
        />
        <DateInput
          aria-label={t("list.filters.to")}
          value={search.to ?? ""}
          onChange={(v) => patch({ to: v || undefined })}
          className="w-full sm:w-40"
          data-testid="visits-filter-to"
        />
        {!isField ? (
          <Select
            value={search.areaId ?? ALL}
            onValueChange={(v) => patch({ areaId: v === ALL ? undefined : v })}
          >
            <SelectTrigger
              aria-label={t("list.filters.area")}
              className={cn(listFilterControlClass, "w-full sm:w-[200px]")}
              data-testid="visits-filter-area"
            >
              <SelectValue placeholder={t("list.filters.areaAll")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("list.filters.areaAll")}</SelectItem>
              {areas.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {showEmployee ? (
          <Select
            value={search.employeeId ?? ALL}
            onValueChange={(v) => patch({ employeeId: v === ALL ? undefined : v })}
          >
            <SelectTrigger
              aria-label={t("list.filters.employee")}
              className={cn(listFilterControlClass, "w-full sm:w-[220px]")}
              data-testid="visits-filter-employee"
            >
              <SelectValue placeholder={t("list.filters.employeeAll")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("list.filters.employeeAll")}</SelectItem>
              {employees.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <Select
          value={search.treatmentType ?? ALL}
          onValueChange={(v) =>
            patch({ treatmentType: v === ALL ? undefined : (v as ServiceTypeT) })
          }
        >
          <SelectTrigger
            aria-label={t("list.filters.treatmentType")}
            className={cn(listFilterControlClass, "w-full sm:w-[190px]")}
            data-testid="visits-filter-type"
          >
            <SelectValue placeholder={t("list.filters.treatmentAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("list.filters.treatmentAll")}</SelectItem>
            {Object.values(ServiceType).map((type) => (
              <SelectItem key={type} value={type}>
                {t(`treatmentTypes.${type}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={search.status ?? ALL}
          onValueChange={(v) =>
            patch({ status: v === ALL ? undefined : (v as "ACTIVE" | "CANCELLED") })
          }
        >
          <SelectTrigger
            aria-label={t("list.filters.status")}
            className={cn(listFilterControlClass, "w-full sm:w-[160px]")}
            data-testid="visits-filter-status"
          >
            <SelectValue placeholder={t("list.filters.statusAll")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("list.filters.statusAll")}</SelectItem>
            <SelectItem value="ACTIVE">{t("status.ACTIVE")}</SelectItem>
            <SelectItem value="CANCELLED">{t("status.CANCELLED")}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>

      {listQuery.isLoading ? (
        <TableSkeleton rows={6} cols={7} label={t("empty")} />
      ) : items.length === 0 ? (
        <div data-testid="visits-empty">
          <EmptyState message={t("empty")} />
        </div>
      ) : (
        <>
          <div data-testid="visits-table">
            <ResponsiveList
              table={
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("list.columns.site")}</TableHead>
                      <TableHead>{t("list.columns.client")}</TableHead>
                      <TableHead>{t("list.columns.area")}</TableHead>
                      <TableHead>{t("list.columns.date")}</TableHead>
                      <TableHead>{t("list.columns.treatment")}</TableHead>
                      <TableHead>{t("list.columns.employees")}</TableHead>
                      <TableHead>{t("list.columns.status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((v) => (
                      <TableRow
                        key={v.id}
                        interactive
                        data-testid={`visit-row-${v.id}`}
                        onClick={() => openVisit(v.id)}
                      >
                        <TableCell className="font-medium text-ink">{v.site.name}</TableCell>
                        <TableCell>{v.site.clientName ?? "—"}</TableCell>
                        <TableCell>{v.site.areaName ?? "—"}</TableCell>
                        <TableCell className="num text-ink-muted">
                          {formatIsoDate(v.visitDate)}
                        </TableCell>
                        <TableCell>{t(`treatmentTypes.${v.treatmentType}`)}</TableCell>
                        <TableCell className="max-w-[16rem] truncate text-ink-muted">
                          {employeesLabel(v)}
                        </TableCell>
                        <TableCell>{statusBadge(v)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              }
              cards={
                <ul className="space-y-3" data-testid="visits-cards">
                  {items.map((v) => (
                    <li key={v.id}>
                      <MobileListCard
                        onClick={() => openVisit(v.id)}
                        data-testid={`visit-card-${v.id}`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 truncate text-sm font-semibold text-ink">
                            {v.site.name}
                          </p>
                          {statusBadge(v)}
                        </div>
                        <p className="mt-2 text-xs tabular-nums text-ink-muted">
                          {formatIsoDate(v.visitDate)}
                        </p>
                      </MobileListCard>
                    </li>
                  ))}
                </ul>
              }
            />
          </div>
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPageChange={(p) => patch({ page: p })}
          />
        </>
      )}
    </div>
  );
}
