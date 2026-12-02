import {
  ExpirationKind,
  ReportKind,
  RevenueGrouping,
  type ReportKind as ReportKindT,
} from "@ddcrm/shared";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { ArrowLeft, ChevronDown, Download, FileSpreadsheet, FileText } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, isApiRequestError } from "@/api/mutator";
import { EmptyState } from "@/components/empty-state";
import { ListToolbar, listFilterControlClass } from "@/components/list-chrome";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusBadge, type StatusVariant } from "@/components/status-badge";
import { ScheduleStatus } from "@ddcrm/shared";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  buildReportExportUrl,
  reportKindFromSlug,
} from "@/lib/report-kind";
import { cn } from "@/lib/utils";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { translateApiError } from "@/lib/error-message";

export const Route = createFileRoute("/_shell/reports_/$kind")({
  component: ReportKindPage,
});

function expirationKindLabel(
  t: TFunction<"reports">,
  kind: string,
): string {
  if (kind === ExpirationKind.CERTIFICATE) return t("expirationKind.CERTIFICATE");
  if (kind === ExpirationKind.AGREEMENT) return t("expirationKind.AGREEMENT");
  if (kind === ExpirationKind.FOOD) return t("expirationKind.FOOD");
  return kind;
}

function coverageBadgeVariant(status: string): StatusVariant {
  switch (status) {
    case ScheduleStatus.SERVICED:
      return "ok";
    case ScheduleStatus.UPCOMING:
      return "warn";
    case ScheduleStatus.OVERDUE:
      return "bad";
    default:
      return "neutral";
  }
}

type ReportPage = {
  items: Array<Record<string, unknown>>;
  totals: Record<string, unknown>;
  filter: Record<string, unknown>;
  page: number;
  pageSize: number;
  total: number;
};

function ReportExportMenu({
  onExport,
}: {
  onExport: (format: "excel" | "pdf") => void;
}) {
  const { t } = useTranslation("reports");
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

  function choose(format: "excel" | "pdf") {
    setOpen(false);
    onExport(format);
  }

  return (
    <div ref={rootRef} className="relative">
      <Button
        type="button"
        id={triggerId}
        variant="primary"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        data-testid="report-export-menu"
        onClick={() => setOpen((v) => !v)}
      >
        <Download />
        {t("export.label")}
        <ChevronDown
          className={cn("size-4 transition-transform", open && "rotate-180")}
          aria-hidden="true"
        />
      </Button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          className={cn(
            "absolute top-full right-0 z-50 mt-2 w-44 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#ffffff] py-1.5",
            "shadow-[0_12px_32px_rgb(15_23_42/0.12)]",
          )}
        >
          <button
            type="button"
            role="menuitem"
            data-testid="report-export-excel"
            onClick={() => choose("excel")}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[#1E293B] hover:bg-[#F8FAFC]"
          >
            <FileSpreadsheet className="size-4 shrink-0 text-[#64748B]" aria-hidden="true" />
            {t("export.excel")}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="report-export-pdf"
            onClick={() => choose("pdf")}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-[#1E293B] hover:bg-[#F8FAFC]"
          >
            <FileText className="size-4 shrink-0 text-[#64748B]" aria-hidden="true" />
            {t("export.pdf")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ReportKindPage() {
  const { kind: kindSlug } = Route.useParams();
  const reportKind = reportKindFromSlug(kindSlug);
  const { t } = useTranslation("reports");
  const { t: te } = useTranslation("errors");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [groupBy, setGroupBy] = useState<string>("");
  const [exportError, setExportError] = useState<string | null>(null);

  const filters = useMemo(
    () => ({
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(groupBy && reportKind === ReportKind.REVENUE ? { groupBy } : {}),
    }),
    [from, to, groupBy, reportKind],
  );

  const query = useQuery({
    queryKey: ["reports", reportKind, page, pageSize, filters],
    enabled: reportKind !== null,
    queryFn: async () => {
      if (!reportKind) throw new Error("invalid kind");
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        ...filters,
      });
      // apiFetch returns { data, status, headers } (Orval mutator shape).
      const res = (await apiFetch(
        `/api/reports/${reportKind}?${params.toString()}`,
      )) as unknown as { data: ReportPage };
      return res.data;
    },
  });

  if (!reportKind) {
    return <EmptyState message={t("invalid")} />;
  }
  const kind = reportKind;

  const data = query.data;
  const errorMessage =
    query.error && isApiRequestError(query.error)
      ? translateApiError(te, query.error.code)
      : query.error
        ? te("unknown")
        : null;

  function triggerExport(format: "excel" | "pdf") {
    setExportError(null);
    const url = buildReportExportUrl(kind, format, filters);
    // Direct download — same filters as JSON; no client-side generation.
    window.location.assign(url);
  }

  return (
    <div data-testid={`report-page-${kind}`}>
      <PageHeader
        title={t(`kinds.${kind}.title`)}
        description={t(`kinds.${kind}.description`)}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" asChild>
              <Link to="/reports" activeOptions={{ exact: true }} data-testid="report-back">
                <ArrowLeft />
                {t("back")}
              </Link>
            </Button>
            <ReportExportMenu onExport={triggerExport} />
          </div>
        }
      />

      <ListToolbar data-testid="report-filter-bar">
        <DateInput
          aria-label={t("filters.from")}
          id="report-from"
          value={from}
          onChange={(v) => {
            setFrom(v);
            setPage(1);
          }}
          data-testid="report-filter-from"
          className="w-full sm:w-40"
        />
        <DateInput
          aria-label={t("filters.to")}
          id="report-to"
          value={to}
          onChange={(v) => {
            setTo(v);
            setPage(1);
          }}
          data-testid="report-filter-to"
          className="w-full sm:w-40"
        />
        {kind === ReportKind.REVENUE ? (
          <Select
            value={groupBy || "__none"}
            onValueChange={(v) => {
              setGroupBy(v === "__none" ? "" : v);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label={t("filters.groupBy")} className={cn(listFilterControlClass, "w-full sm:w-44")} data-testid="report-filter-groupby">
              <SelectValue placeholder={t("filters.all")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__none">{t("filters.all")}</SelectItem>
              {Object.values(RevenueGrouping).map((g) => (
                <SelectItem key={g} value={g}>
                  {t(`groupBy.${g}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {kind === ReportKind.EXPIRATIONS ? (
          <div className="text-sm text-ink-muted">
            {[
              t("expirationKind.CERTIFICATE"),
              t("expirationKind.AGREEMENT"),
              t("expirationKind.FOOD"),
            ].join(" · ")}
          </div>
        ) : null}
        <Select
          value={String(pageSize)}
          onValueChange={(v) => {
            setPageSize(Number(v));
            setPage(1);
          }}
        >
          <SelectTrigger aria-label={t("pageSize")} className={cn(listFilterControlClass, "w-24")} data-testid="report-page-size">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[20, 50, 100].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="secondary"
          className="rounded-lg"
          onClick={() => void query.refetch()}
          data-testid="report-refresh"
        >
          {t("refresh")}
        </Button>
      </ListToolbar>

      {errorMessage ? (
        <p className="mb-3 text-sm text-danger" data-testid="report-error">
          {errorMessage}
        </p>
      ) : null}
      {exportError ? (
        <p className="mb-3 text-sm text-danger" data-testid="report-export-error">
          {exportError}
        </p>
      ) : null}

      {query.isLoading ? (
        <p className="text-sm text-ink-muted">{t("loading")}</p>
      ) : !data || data.items.length === 0 ? (
        <div data-testid="report-empty">
          <EmptyState message={t("empty")} />
        </div>
      ) : (
        <>
          <ReportTable
            kind={kind}
            items={data.items}
            totals={data.totals}
            groupBy={groupBy}
            t={t}
          />
          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

function isEmptyLabel(value: unknown): boolean {
  return value == null || value === "" || value === "—";
}

/** Null / empty labels (e.g. invoice without a site) render as an em dash. */
function displayLabel(value: unknown): string {
  return isEmptyLabel(value) ? "—" : String(value);
}

function ReportTable({
  kind,
  items,
  totals,
  groupBy,
  t,
}: {
  kind: ReportKindT;
  items: Array<Record<string, unknown>>;
  totals: Record<string, unknown>;
  groupBy?: string;
  t: TFunction<"reports">;
}) {
  if (kind === ReportKind.REVENUE) {
    const grouped = Boolean(groupBy);
    const groupedBySiteOrArea =
      groupBy === RevenueGrouping.SITE || groupBy === RevenueGrouping.AREA;
    // Invoices without a site (D29) fall into the "—" group; explain it once under the table.
    const hasNoSiteRows = groupedBySiteOrArea
      ? items.some((row) => isEmptyLabel(row.groupLabel))
      : items.some((row) => row.siteName == null);
    return (
      <>
      <Table data-testid="report-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.number")}</TableHead>
            <TableHead>{t("columns.client")}</TableHead>
            <TableHead>{t("columns.site")}</TableHead>
            <TableHead className="text-right">{t("columns.net")}</TableHead>
            <TableHead className="text-right">{t("columns.vat")}</TableHead>
            <TableHead className="text-right">{t("columns.gross")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row, i) => (
            <TableRow key={String(row.documentId ?? row.groupKey ?? i)}>
              <TableCell>
                {grouped
                  ? displayLabel(row.groupLabel)
                  : displayLabel(row.number)}
              </TableCell>
              <TableCell>
                {grouped && groupBy !== RevenueGrouping.CLIENT ? "—" : displayLabel(row.clientName)}
              </TableCell>
              <TableCell data-testid="report-site-cell">
                {grouped && groupBy !== RevenueGrouping.SITE ? "—" : displayLabel(row.siteName)}
              </TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.netAmount))}
              </TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.vatAmount))}
              </TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.grossAmount))}
              </TableCell>
            </TableRow>
          ))}
          <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
            <TableCell colSpan={3}>{t("totals")}</TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.netAmount))}
            </TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.vatAmount))}
            </TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.grossAmount))}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
      {hasNoSiteRows ? (
        <p className="mt-2 text-sm text-ink-muted" data-testid="report-no-site-note">
          {t("noSiteNote")}
        </p>
      ) : null}
      </>
    );
  }

  if (kind === ReportKind.SERVICE_COVERAGE) {
    return (
      <Table data-testid="report-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.site")}</TableHead>
            <TableHead>{t("columns.area")}</TableHead>
            <TableHead>{t("columns.month")}</TableHead>
            <TableHead>{t("columns.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row) => (
            <TableRow key={`${row.siteId}-${row.month}`}>
              <TableCell>{String(row.siteName)}</TableCell>
              <TableCell>{String(row.areaName ?? "—")}</TableCell>
              <TableCell>{String(row.month)}</TableCell>
              <TableCell>
                <StatusBadge variant={coverageBadgeVariant(String(row.status))}>
                  {String(row.status)}
                </StatusBadge>
              </TableCell>
            </TableRow>
          ))}
          <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
            <TableCell colSpan={4} className="text-sm text-ink-muted">
              {Object.entries(totals)
                .map(([k, v]) => `${k}: ${v}`)
                .join(" · ")}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );
  }

  if (kind === ReportKind.OUTSTANDING) {
    return (
      <Table data-testid="report-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.number")}</TableHead>
            <TableHead>{t("columns.client")}</TableHead>
            <TableHead>{t("columns.dueDate")}</TableHead>
            <TableHead className="text-right">{t("columns.gross")}</TableHead>
            <TableHead className="text-right">{t("columns.paid")}</TableHead>
            <TableHead className="text-right">{t("columns.outstanding")}</TableHead>
            <TableHead>{t("columns.aging")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row) => (
            <TableRow key={String(row.invoiceId)}>
              <TableCell>{String(row.number)}</TableCell>
              <TableCell>{String(row.clientName)}</TableCell>
              <TableCell>{formatIsoDate(String(row.dueDate))}</TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.grossAmount))}
              </TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.paidSum))}
              </TableCell>
              <TableCell className="num text-right">
                {formatMoney(Number(row.outstanding))}
              </TableCell>
              <TableCell data-testid="report-aging-bucket">
                {row.agingBucket
                  ? t(`agingBuckets.${String(row.agingBucket)}` as "agingBuckets.0_30", {
                      defaultValue: String(row.agingBucket),
                    })
                  : "—"}
              </TableCell>
            </TableRow>
          ))}
          <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
            <TableCell colSpan={5}>{t("totals")}</TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.outstanding))}
            </TableCell>
            <TableCell />
          </TableRow>
        </TableBody>
      </Table>
    );
  }

  if (kind === ReportKind.CASH) {
    return (
      <Table data-testid="report-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.employee")}</TableHead>
            <TableHead>{t("columns.date")}</TableHead>
            <TableHead className="text-right">{t("columns.collected")}</TableHead>
            <TableHead className="text-right">{t("columns.handedOver")}</TableHead>
            <TableHead className="text-right">{t("columns.netCash")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row, i) => {
            const net = Number(row.net);
            return (
              <TableRow key={`${row.employeeId}-${row.date}-${i}`}>
                <TableCell>{String(row.employeeName)}</TableCell>
                <TableCell>{formatIsoDate(String(row.date))}</TableCell>
                <TableCell className="num text-right">
                  {formatMoney(Number(row.collected))}
                </TableCell>
                <TableCell className="num text-right">
                  {formatMoney(Number(row.handedOver))}
                </TableCell>
                <TableCell
                  className={`num text-right ${net < 0 ? "text-warn-ink" : ""}`}
                >
                  {formatMoney(net)}
                </TableCell>
              </TableRow>
            );
          })}
          <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
            <TableCell colSpan={2}>{t("totals")}</TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.collected))}
            </TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.handedOver))}
            </TableCell>
            <TableCell className="num text-right">
              {formatMoney(Number(totals.net))}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );
  }

  if (kind === ReportKind.EXPIRATIONS) {
    return (
      <Table data-testid="report-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.kind")}</TableHead>
            <TableHead>{t("columns.subject")}</TableHead>
            <TableHead>{t("columns.site")}</TableHead>
            <TableHead>{t("columns.dueDate")}</TableHead>
            <TableHead>{t("columns.status")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((row) => (
            <TableRow key={`${row.kind}-${row.entityId}`}>
              <TableCell>
                {expirationKindLabel(t, String(row.kind))}
              </TableCell>
              <TableCell>{String(row.subject)}</TableCell>
              <TableCell>{String(row.siteName ?? "—")}</TableCell>
              <TableCell>{formatIsoDate(String(row.dueDate))}</TableCell>
              <TableCell>{String(row.status)}</TableCell>
            </TableRow>
          ))}
          <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
            <TableCell colSpan={5} className="text-sm text-ink-muted">
              {Object.entries(totals)
                .map(([k, v]) => `${expirationKindLabel(t, k)}: ${v}`)
                .join(" · ")}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );
  }

  // PRODUCTS
  return (
    <Table data-testid="report-table">
      <TableHeader>
        <TableRow>
          <TableHead>{t("columns.product")}</TableHead>
          <TableHead>{t("columns.activeSubstances")}</TableHead>
          <TableHead>{t("columns.unit")}</TableHead>
          <TableHead className="text-right">{t("columns.quantity")}</TableHead>
          <TableHead>{t("columns.period")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((row, i) => (
          <TableRow key={`${row.productId}-${row.period}-${i}`}>
            <TableCell>{String(row.productName)}</TableCell>
            <TableCell>{String(row.activeSubstances ?? "—")}</TableCell>
            <TableCell>{String(row.unit)}</TableCell>
            <TableCell className="num text-right">
              {String(row.totalQuantity)}
            </TableCell>
            <TableCell>{String(row.period)}</TableCell>
          </TableRow>
        ))}
        <TableRow data-testid="report-totals" className="sticky bottom-0 bg-[#F8FAFC] font-semibold">
          <TableCell colSpan={5} className="text-sm text-ink-muted">
            {Object.entries((totals.byUnit as Record<string, string>) ?? {})
              .map(([unit, qty]) => `${qty} ${unit}`)
              .join(" · ") || t("empty")}
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}
