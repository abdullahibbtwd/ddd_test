import { DocumentType, InvoiceStatus } from "@ddcrm/shared";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInvoicesControllerList } from "@/api/generated/invoices/invoices";
import { EmptyState } from "@/components/empty-state";
import { FilterBar } from "@/components/filter-bar";
import {
  MobileListCard,
  ResponsiveList,
  listFilterControlClass,
} from "@/components/list-chrome";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DateInput } from "@/components/ui/date-input";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { ClientSearchFilter } from "./-client-search-filter";
import { InvoiceBatchDrawer } from "./-invoice-batch-drawer";

const PAGE_SIZE = 20;

type StatusFilter = "all" | "DRAFT" | "ISSUED" | "other";
type TypeFilter = "all" | "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";

type InvoicesSearch = {
  clientId?: string;
  status?: StatusFilter;
  type?: TypeFilter;
  from?: string;
  to?: string;
  page?: number;
};

const isoDay = (v: unknown) =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;

/** Task 24 (D19): client / status / type / period filters, all deep-linkable. */
export const Route = createFileRoute("/_shell/invoices")({
  validateSearch: (search: Record<string, unknown>): InvoicesSearch => ({
    clientId: typeof search.clientId === "string" && search.clientId ? search.clientId : undefined,
    status:
      search.status === "DRAFT" || search.status === "ISSUED" || search.status === "other"
        ? search.status
        : undefined,
    type:
      search.type === "INVOICE" || search.type === "CREDIT_NOTE" || search.type === "DEBIT_NOTE"
        ? search.type
        : undefined,
    from: isoDay(search.from),
    to: isoDay(search.to),
    page: typeof search.page === "number" && search.page > 1 ? search.page : undefined,
  }),
  component: InvoicesPage,
});

function isoDateFromTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  return iso.slice(0, 10);
}

type DisplayStatus =
  | "DRAFT"
  | "ISSUED"
  | "CANCELLED_BY_CREDIT_NOTE"
  | "PAID"
  | "PARTIALLY_PAID";

function moneyCents(value: string): number {
  const [whole = "0", frac = ""] = value.split(".");
  const sign = whole.startsWith("-") ? -1 : 1;
  const digits = whole.replace("-", "");
  return sign * (Number(digits) * 100 + Number((frac + "00").slice(0, 2)));
}

/** DB status stays ISSUED. PAID / PARTIALLY_PAID are display-only. */
function invoiceDisplayStatus(row: {
  status: string;
  grossAmount: string;
  outstanding?: string | null;
}): DisplayStatus {
  if (row.status !== "ISSUED" || row.outstanding == null || row.outstanding === "") {
    return row.status as DisplayStatus;
  }
  const outstanding = moneyCents(row.outstanding);
  const gross = moneyCents(row.grossAmount);
  if (outstanding <= 0) return "PAID";
  if (outstanding < gross) return "PARTIALLY_PAID";
  return "ISSUED";
}

function invoiceStatusVariant(display: DisplayStatus): "ok" | "warn" | "neutral" {
  if (display === "PAID" || display === "ISSUED") return "ok";
  if (display === "PARTIALLY_PAID" || display === "CANCELLED_BY_CREDIT_NOTE") return "warn";
  return "neutral";
}

function statusQueryParam(filter: StatusFilter): string | undefined {
  if (filter === "all") return undefined;
  if (filter === "other") return InvoiceStatus.CANCELLED_BY_CREDIT_NOTE;
  return filter;
}

function InvoicesPage() {
  const { t } = useTranslation("invoices");
  const navigate = useNavigate({ from: "/invoices" });
  const search = Route.useSearch();
  const page = search.page ?? 1;
  const statusFilter: StatusFilter = search.status ?? "all";
  const typeFilter: TypeFilter = search.type ?? "all";
  const [clientLabel, setClientLabel] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);

  function patch(next: Partial<InvoicesSearch>) {
    void navigate({ search: (prev) => ({ ...prev, ...next, page: next.page }) });
  }

  const listParams = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      status: statusQueryParam(statusFilter),
      ...(typeFilter !== "all" ? { type: typeFilter } : {}),
      ...(search.clientId ? { clientId: search.clientId } : {}),
      ...(search.from ? { from: search.from } : {}),
      ...(search.to ? { to: search.to } : {}),
    }),
    [page, statusFilter, typeFilter, search.clientId, search.from, search.to],
  );

  const listQuery = useInvoicesControllerList(listParams);
  const items = listQuery.data?.data.items ?? [];
  const total = listQuery.data?.data.total ?? 0;
  const isLoading = listQuery.isLoading;
  const isError = listQuery.isError;

  /** Muted «Кредитно»/«Дебитно» tag next to the number of credit/debit rows (D19). */
  function docTag(documentType: string) {
    if (documentType === DocumentType.CREDIT_NOTE || documentType === DocumentType.DEBIT_NOTE) {
      return (
        <span
          className="ml-2 text-xs font-normal text-ink-muted"
          data-testid="invoice-doc-tag"
        >
          {t(`docTag.${documentType}`)}
        </span>
      );
    }
    return null;
  }

  return (
    <div>
      <PageHeader
        title={t("title")}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setBatchOpen(true)}
              data-testid="batch-invoicing-open"
            >
              {t("batchInvoicing")}
            </Button>
            <Button asChild>
              <Link to="/invoices/new">{t("newInvoice")}</Link>
            </Button>
          </div>
        }
      />

      <FilterBar className="flex-wrap" data-testid="invoices-filters">
        <ClientSearchFilter
          className="w-full sm:w-64"
          data-testid="invoices-filter-client"
          value={search.clientId ?? null}
          label={clientLabel}
          placeholder={t("filters.client")}
          emptyMessage={t("filters.clientEmpty")}
          onChange={(id, name) => {
            setClientLabel(name);
            patch({ clientId: id ?? undefined });
          }}
        />
        <Select
          value={statusFilter}
          onValueChange={(value) =>
            patch({ status: value === "all" ? undefined : (value as StatusFilter) })
          }
        >
          <SelectTrigger
            className={cn(listFilterControlClass, "w-full sm:w-44")}
            aria-label={t("filters.status")}
            data-testid="invoices-filter-status"
          >
            <SelectValue placeholder={t("filters.status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("filters.statusAll")}</SelectItem>
            <SelectItem value="DRAFT">{t("filters.statusDraft")}</SelectItem>
            <SelectItem value="ISSUED">{t("filters.statusIssued")}</SelectItem>
            <SelectItem value="other">{t("filters.statusOther")}</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={typeFilter}
          onValueChange={(value) =>
            patch({ type: value === "all" ? undefined : (value as TypeFilter) })
          }
        >
          <SelectTrigger
            className={cn(listFilterControlClass, "w-full sm:w-44")}
            aria-label={t("filters.type")}
            data-testid="invoices-filter-type"
          >
            <SelectValue placeholder={t("filters.type")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("filters.typeAll")}</SelectItem>
            <SelectItem value="INVOICE">{t("filters.typeInvoice")}</SelectItem>
            <SelectItem value="CREDIT_NOTE">{t("filters.typeCredit")}</SelectItem>
            <SelectItem value="DEBIT_NOTE">{t("filters.typeDebit")}</SelectItem>
          </SelectContent>
        </Select>
        <DateInput
          aria-label={t("filters.from")}
          value={search.from ?? ""}
          onChange={(v) => patch({ from: v || undefined })}
          className="w-full sm:w-40"
          data-testid="invoices-filter-from"
        />
        <DateInput
          aria-label={t("filters.to")}
          value={search.to ?? ""}
          onChange={(v) => patch({ to: v || undefined })}
          className="w-full sm:w-40"
          data-testid="invoices-filter-to"
        />
      </FilterBar>

      {isLoading ? (
        <TableSkeleton rows={6} cols={6} label={t("empty")} />
      ) : isError || items.length === 0 ? (
        <EmptyState message={t("empty")} />
      ) : (
        <>
          <ResponsiveList
            table={
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.number")}</TableHead>
                <TableHead>{t("columns.client")}</TableHead>
                <TableHead>{t("columns.date")}</TableHead>
                <TableHead>{t("columns.status")}</TableHead>
                <TableHead numeric>{t("columns.amount")}</TableHead>
                <TableHead className="text-right">{t("columns.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((row) => {
                const dateIso =
                  row.status === InvoiceStatus.ISSUED ||
                  row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE
                    ? isoDateFromTimestamp(row.issuedAt)
                    : isoDateFromTimestamp(row.createdAt);
                const display = invoiceDisplayStatus(row);
                const statusVariant = invoiceStatusVariant(display);
                return (
                  <Fragment key={row.id}>
                  <TableRow
                    interactive
                    onClick={() => void navigate({ to: "/invoices/$id", params: { id: row.id } })}
                  >
                    <TableCell className="font-mono text-sm font-medium text-ink">
                      {row.number ?? t("draftLabel")}
                      {docTag(row.documentType)}
                    </TableCell>
                    <TableCell className="font-medium text-ink">{row.clientName}</TableCell>
                    <TableCell className="num text-ink-muted">
                      {dateIso ? formatIsoDate(dateIso) : t("emDash")}
                    </TableCell>
                    <TableCell>
                      <StatusBadge variant={statusVariant} data-testid={`invoice-status-${row.id}`}>
                        {t(`status.${display}`)}
                      </StatusBadge>
                    </TableCell>
                    <TableCell numeric className="num font-semibold text-ink">
                      {formatMoney(Number(row.grossAmount))}
                    </TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      <Button asChild variant="ghost" size="sm" className="text-accent hover:text-accent-hover">
                        <Link to="/invoices/$id" params={{ id: row.id }}>
                          {t("open")}
                          <ChevronRight className="size-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                  {(row.relatedNotes ?? []).map((note) => (
                    <TableRow
                      key={note.id}
                      interactive
                      data-testid={`invoice-related-note-${note.id}`}
                      onClick={() =>
                        void navigate({ to: "/invoices/$id", params: { id: note.id } })
                      }
                    >
                      <TableCell className="pl-8 font-mono text-xs text-ink-muted">
                        {t("relatedNoteLabel", {
                          type: t(`documentType.${note.documentType}`),
                          number: note.number ?? t("emDash"),
                        })}
                      </TableCell>
                      <TableCell className="text-xs text-ink-muted" />
                      <TableCell className="num text-xs text-ink-muted">
                        {formatIsoDate(isoDateFromTimestamp(note.createdAt))}
                      </TableCell>
                      <TableCell />
                      <TableCell numeric className="num text-xs text-ink-muted">
                        {formatMoney(Number(note.grossAmount))}
                      </TableCell>
                      <TableCell />
                    </TableRow>
                  ))}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
            }
            cards={
              <ul className="space-y-3">
                {items.map((row) => {
                  const dateIso =
                    row.status === InvoiceStatus.ISSUED ||
                    row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE
                      ? isoDateFromTimestamp(row.issuedAt)
                      : isoDateFromTimestamp(row.createdAt);
                  const display = invoiceDisplayStatus(row);
                  const statusVariant = invoiceStatusVariant(display);
                  return (
                    <li key={row.id}>
                      <MobileListCard
                        onClick={() =>
                          void navigate({ to: "/invoices/$id", params: { id: row.id } })
                        }
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 truncate font-mono text-sm font-semibold text-[#0F172A]">
                            {row.number ?? t("draftLabel")}
                            {docTag(row.documentType)}
                          </p>
                          <StatusBadge variant={statusVariant}>
                            {t(`status.${display}`)}
                          </StatusBadge>
                        </div>
                        <p className="mt-1.5 truncate text-sm text-[#475569]">{row.clientName}</p>
                        <div className="mt-2.5 flex items-center justify-between gap-3">
                          <span className="text-xs tabular-nums text-[#64748B]">
                            {dateIso ? formatIsoDate(dateIso) : t("emDash")}
                          </span>
                          <span className="text-sm font-semibold tabular-nums text-[#0F172A]">
                            {formatMoney(Number(row.grossAmount))}
                          </span>
                        </div>
                      </MobileListCard>
                      {(row.relatedNotes ?? []).length > 0 ? (
                        <ul className="mt-1 space-y-1 pl-5 text-xs text-[#64748B]">
                          {(row.relatedNotes ?? []).map((note) => (
                            <li key={note.id}>
                              <Link to="/invoices/$id" params={{ id: note.id }}>
                                {t("relatedNoteLabel", {
                                  type: t(`documentType.${note.documentType}`),
                                  number: note.number ?? t("emDash"),
                                })}
                                {t("metaSep")}
                                <span className="tabular-nums">
                                  {formatMoney(Number(note.grossAmount))}
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            }
          />
          <Pagination
            page={page}
            pageSize={PAGE_SIZE}
            total={total}
            onPageChange={(p) => patch({ page: p })}
           />
        </>
      )}

      <InvoiceBatchDrawer
        open={batchOpen}
        onOpenChange={setBatchOpen}
        onDone={() => void listQuery.refetch()}
      />
    </div>
  );
}
