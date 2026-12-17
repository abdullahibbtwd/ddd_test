import {
  addCalendarMonths,
  AgreementServiceType,
  AgreementStatus,
  todayInSofia,
  type AgreementItem,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getAgreementsControllerListQueryKey,
  useAgreementsControllerCreate,
  useAgreementsControllerList,
  useAgreementsControllerRenew,
  useAgreementsControllerUpdate,
} from "@/api/generated/agreements/agreements";
import type {
  AgreementCreateBodyDto,
  AgreementsControllerListParams,
} from "@/api/generated/model";
import { useSitesControllerList } from "@/api/generated/sites/sites";
import { isApiRequestError } from "@/api/mutator";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Drawer } from "@/components/drawer";
import { EmptyState } from "@/components/empty-state";
import { FormField } from "@/components/form-field";
import {
  ListToolbar,
  listFilterControlClass,
  PrimaryNewButton,
  ResponsiveList,
} from "@/components/list-chrome";
import { PageHeader } from "@/components/page-header";
import { Pagination } from "@/components/pagination";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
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
import { TableSkeleton } from "@/components/ui/skeleton";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { translateApiError } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import { ClientSearchFilter } from "./-client-search-filter";

export const Route = createFileRoute("/_shell/agreements")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { agreementId?: string; expiringWithin?: number } => {
    const raw = search.expiringWithin;
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    return {
      agreementId: typeof search.agreementId === "string" ? search.agreementId : undefined,
      // D25: dashboard «Договори, изтичащи ≤7 дни» → `?expiringWithin=7` (same name the API reads).
      expiringWithin: Number.isFinite(n) && n >= 0 ? n : undefined,
    };
  },
  component: AgreementsPage,
});

const PAGE_SIZE = 20;
/** Select options for the agreement service type (СЖП / проби от храна / друго). */
export const AGREEMENT_SERVICE_TYPES = Object.values(AgreementServiceType);

/** D30: prefer the server-computed display status (adds «Изтича»); fall back to the stored one. */
function displayStatusOf(item: AgreementItem): string {
  return item.displayStatus ?? item.status;
}

function statusVariant(status: string) {
  if (status === AgreementStatus.ACTIVE) return "ok" as const;
  if (status === AgreementStatus.EXPIRED) return "bad" as const;
  if (status === AgreementStatus.TERMINATED) return "neutral" as const;
  return "warn" as const;
}

function AgreementsPage() {
  const search = useSearch({ from: "/_shell/agreements" });
  const { t } = useTranslation("agreements");
  const { t: te } = useTranslation("errors");
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("all");
  const [serviceFilter, setServiceFilter] = useState("all");
  const [listClientId, setListClientId] = useState<string | null>(null);
  const [listClientLabel, setListClientLabel] = useState("");
  const [expiringWithin, setExpiringWithin] = useState(
    search.expiringWithin != null ? String(search.expiringWithin) : "",
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [renewTarget, setRenewTarget] = useState<AgreementItem | null>(null);
  const [editTarget, setEditTarget] = useState<AgreementItem | null>(null);
  const [editSigned, setEditSigned] = useState("");
  const [editExpires, setEditExpires] = useState("");
  const [editValue, setEditValue] = useState("");

  const [clientId, setClientId] = useState("");
  const [clientLabel, setClientLabel] = useState("");
  const [siteId, setSiteId] = useState("");
  const [serviceType, setServiceType] = useState<string>(AgreementServiceType.SMS);
  const [signedAt, setSignedAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [contractValue, setContractValue] = useState("");

  const listParams = useMemo(
    () =>
      ({
      page,
      pageSize: PAGE_SIZE,
      clientId: listClientId ?? undefined,
      status:
        statusFilter === "all"
          ? undefined
          : (statusFilter as
              | "ACTIVE"
              | "EXPIRED"
              | "TERMINATED"
              | "RENEWED"),
      serviceType: serviceFilter === "all" ? undefined : serviceFilter,
      expiringWithin: expiringWithin ? Number(expiringWithin) : undefined,
      }) as AgreementsControllerListParams,
    [page, listClientId, statusFilter, serviceFilter, expiringWithin],
  );

  const listQuery = useAgreementsControllerList(listParams);
  // D28: client first; sites are filtered server-side by the chosen client.
  const sitesQuery = useSitesControllerList(
    { page: 1, pageSize: 100, clientId: clientId || undefined },
    { query: { enabled: Boolean(clientId) } },
  );
  const createMutation = useAgreementsControllerCreate();
  const renewMutation = useAgreementsControllerRenew();
  const updateMutation = useAgreementsControllerUpdate();

  const items = (listQuery.data?.data.items ?? []) as AgreementItem[];
  const total = listQuery.data?.data.total ?? 0;
  const sites = clientId ? (sitesQuery.data?.data.items ?? []) : [];

  const renewSignedAt = todayInSofia(new Date());
  const renewExpiresAt = renewTarget
    ? addCalendarMonths(renewTarget.expiresAt, 12)
    : "";

  async function handleCreate() {
    try {
      await createMutation.mutateAsync({
        data: {
          clientId,
          siteId,
          serviceType: serviceType as unknown as AgreementCreateBodyDto["serviceType"],
          signedAt,
          expiresAt,
          contractValue,
        } satisfies AgreementCreateBodyDto,
      });
      toast.success(t("toast.created"));
      setCreateOpen(false);
      void queryClient.invalidateQueries({
        queryKey: getAgreementsControllerListQueryKey(),
      });
    } catch (error) {
      if (isApiRequestError(error)) toast.error(translateApiError(te, error.code));
    }
  }

  async function handleSaveEdit() {
    if (!editTarget || updateMutation.isPending) return;
    try {
      await updateMutation.mutateAsync({
        id: editTarget.id,
        data: {
          signedAt: editSigned,
          expiresAt: editExpires,
          contractValue: editValue,
        },
      });
      toast.success(t("toast.updated"));
      setEditTarget(null);
      void queryClient.invalidateQueries({
        queryKey: getAgreementsControllerListQueryKey(),
      });
    } catch (error) {
      if (isApiRequestError(error)) toast.error(translateApiError(te, error.code));
    }
  }

  function openEdit(item: AgreementItem) {
    if (item.storedStatus !== AgreementStatus.ACTIVE) return;
    setEditSigned(item.signedAt);
    setEditExpires(item.expiresAt);
    setEditValue(item.contractValue);
    setEditTarget(item);
  }

  async function handleRenew() {
    if (!renewTarget || renewMutation.isPending) return;
    try {
      await renewMutation.mutateAsync({
        id: renewTarget.id,
        data: { newSignedAt: renewSignedAt, newExpiresAt: renewExpiresAt },
      });
      toast.success(t("toast.renewed"));
      setRenewTarget(null);
      void queryClient.invalidateQueries({
        queryKey: getAgreementsControllerListQueryKey(),
      });
    } catch (error) {
      if (isApiRequestError(error)) toast.error(translateApiError(te, error.code));
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="agreements-page">
      <PageHeader
        title={t("title")}
        actions={
          <PrimaryNewButton
            type="button"
            data-testid="agreements-new"
            onClick={() => setCreateOpen(true)}
          >
            {t("new")}
          </PrimaryNewButton>
        }
      />

      <ListToolbar>
        <ClientSearchFilter
          data-testid="agreements-filter-client"
          className={cn(listFilterControlClass, "w-full sm:w-64")}
          value={listClientId}
          label={listClientLabel}
          placeholder={t("fields.clientPlaceholder")}
          emptyMessage={t("fields.clientEmpty")}
          onChange={(id, name) => {
            setListClientId(id);
            setListClientLabel(name);
            setPage(1);
          }}
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => {
            setStatusFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger
            className={cn(listFilterControlClass, "w-full sm:w-44")}
            aria-label={t("filters.status")}
          >
            <SelectValue placeholder={t("filters.status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("filters.allStatuses")}</SelectItem>
            {Object.values(AgreementStatus).map((s) => (
              <SelectItem key={s} value={s}>
                {t(`status.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={serviceFilter}
          onValueChange={(value) => {
            setServiceFilter(value);
            setPage(1);
          }}
        >
          <SelectTrigger
            className={cn(listFilterControlClass, "w-full sm:w-56")}
            aria-label={t("filters.serviceType")}
            data-testid="agreements-filter-service"
          >
            <SelectValue placeholder={t("filters.serviceType")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("filters.allServices")}</SelectItem>
            {AGREEMENT_SERVICE_TYPES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`serviceType.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          className={cn(listFilterControlClass, "w-full sm:w-44")}
          placeholder={t("filters.expiringWithin")}
          aria-label={t("filters.expiringWithin")}
          value={expiringWithin}
          onChange={(e) => setExpiringWithin(e.target.value)}
        />
      </ListToolbar>

      {listQuery.isLoading ? (
        <TableSkeleton rows={5} cols={7} label={t("empty")} />
      ) : items.length === 0 ? (
        <EmptyState message={t("empty")} />
      ) : (
        <ResponsiveList
          table={
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("columns.client")}</TableHead>
              <TableHead>{t("columns.site")}</TableHead>
              <TableHead>{t("columns.service")}</TableHead>
              <TableHead>{t("columns.expiresAt")}</TableHead>
              <TableHead numeric>{t("columns.value")}</TableHead>
              <TableHead>{t("columns.status")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow
                key={item.id}
                data-testid={`agreement-row-${item.id}`}
                data-selected={search.agreementId === item.id ? "true" : undefined}
                interactive
                onClick={() => openEdit(item)}
              >
                <TableCell className="font-medium text-ink">{item.clientName ?? t("emDash")}</TableCell>
                <TableCell>{item.siteName ?? t("emDash")}</TableCell>
                <TableCell data-testid="agreement-service-type">
                  {t(`serviceType.${item.serviceType}`, { defaultValue: item.serviceType })}
                </TableCell>
                <TableCell className="num text-ink-muted">{formatIsoDate(item.expiresAt)}</TableCell>
                <TableCell numeric className="num font-medium text-ink">{formatMoney(Number(item.contractValue))}</TableCell>
                <TableCell>
                  <StatusBadge
                    variant={statusVariant(displayStatusOf(item))}
                    data-testid="agreement-status"
                  >
                    {t(`status.${displayStatusOf(item)}` as "status.ACTIVE")}
                  </StatusBadge>
                </TableCell>
                <TableCell className="text-right">
                  {item.storedStatus === AgreementStatus.ACTIVE ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="agreements-renew"
                      onClick={(event) => {
                        event.stopPropagation();
                        setRenewTarget(item);
                      }}
                    >
                      {t("renew")}
                    </Button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
          }
          cards={
            <ul className="space-y-3">
              {items.map((item) => (
                <li
                  key={item.id}
                  data-selected={search.agreementId === item.id ? "true" : undefined}
                  className="rounded-xl border border-[#E2E8F0] bg-[#ffffff] p-4 shadow-[0_1px_2px_rgb(15_23_42/0.04)]"
                  onClick={() => openEdit(item)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate font-semibold text-[#0F172A]">
                      {item.clientName ?? t("emDash")}
                    </p>
                    <StatusBadge
                      variant={statusVariant(displayStatusOf(item))}
                      data-testid="agreement-status"
                    >
                      {t(`status.${displayStatusOf(item)}` as "status.ACTIVE")}
                    </StatusBadge>
                  </div>
                  <p className="mt-1.5 truncate text-sm text-[#64748B]">
                    {item.siteName ?? t("emDash")}
                  </p>
                  <p className="mt-0.5 truncate text-sm text-[#64748B]">
                    {t(`serviceType.${item.serviceType}`, { defaultValue: item.serviceType })}
                  </p>
                  <div className="mt-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs tabular-nums text-[#64748B]">
                      {formatIsoDate(item.expiresAt)}
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-[#0F172A]">
                      {formatMoney(Number(item.contractValue))}
                    </span>
                  </div>
                  {item.storedStatus === AgreementStatus.ACTIVE ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="mt-3 w-full"
                      data-testid="agreements-renew-mobile"
                      onClick={(event) => {
                        event.stopPropagation();
                        setRenewTarget(item);
                      }}
                    >
                      {t("renew")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          }
        />
      )}

      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />

      <Drawer open={createOpen} onOpenChange={setCreateOpen} title={t("new")}>
        <div className="flex flex-col gap-3 p-4">
          <FormField label={t("fields.client")}>
            <ClientSearchFilter
              data-testid="agreement-client"
              value={clientId || null}
              label={clientLabel}
              placeholder={t("fields.clientPlaceholder")}
              emptyMessage={t("fields.clientEmpty")}
              onChange={(id, name) => {
                setClientId(id ?? "");
                setClientLabel(name);
                setSiteId("");
              }}
            />
          </FormField>
          <FormField label={t("fields.site")}>
            <Select value={siteId} onValueChange={setSiteId} disabled={!clientId}>
              <SelectTrigger data-testid="agreement-site">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t("fields.serviceType")}>
            <Select value={serviceType} onValueChange={setServiceType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AGREEMENT_SERVICE_TYPES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`serviceType.${s}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t("fields.signedAt")}>
            <DateInput value={signedAt} onChange={setSignedAt} />
          </FormField>
          <FormField label={t("fields.expiresAt")}>
            <DateInput value={expiresAt} onChange={setExpiresAt} />
          </FormField>
          <FormField label={t("fields.contractValue")}>
            <Input value={contractValue} onChange={(e) => setContractValue(e.target.value)} />
          </FormField>
          <Button type="button" onClick={() => void handleCreate()}>
            {t("save")}
          </Button>
        </div>
      </Drawer>

      <Drawer
        open={!!editTarget}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null);
        }}
        title={editTarget?.clientName ?? t("title")}
      >
        <div className="flex flex-col gap-3 p-4">
          <FormField label={t("fields.signedAt")}>
            <DateInput value={editSigned} onChange={setEditSigned} />
          </FormField>
          <FormField label={t("fields.expiresAt")}>
            <DateInput value={editExpires} onChange={setEditExpires} />
          </FormField>
          <FormField label={t("fields.contractValue")}>
            <Input
              data-testid="agreement-edit-value"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
            />
          </FormField>
          <Button
            type="button"
            data-testid="agreement-edit-save"
            onClick={() => void handleSaveEdit()}
            disabled={!editSigned || !editExpires || !editValue}
          >
            {t("save")}
          </Button>
        </div>
      </Drawer>

      <ConfirmDialog
        open={!!renewTarget}
        onOpenChange={(open) => {
          if (!open) setRenewTarget(null);
        }}
        title={t("renewTitle")}
        description={t("renewBody")}
        confirmLabel={t("renewConfirm")}
        cancelLabel={t("cancel")}
        loading={renewMutation.isPending}
        onConfirm={() => void handleRenew()}
      >
        {renewTarget ? (
          <dl className="grid grid-cols-2 gap-2 text-sm" data-testid="agreements-renew-dialog">
            <dt>{t("fields.signedAt")}</dt>
            <dd data-testid="renew-signed-at">{formatIsoDate(renewSignedAt)}</dd>
            <dt>{t("fields.expiresAt")}</dt>
            <dd data-testid="renew-expires-at">{formatIsoDate(renewExpiresAt)}</dd>
            <dt>{t("fields.contractValue")}</dt>
            <dd>{formatMoney(Number(renewTarget.contractValue))}</dd>
          </dl>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
