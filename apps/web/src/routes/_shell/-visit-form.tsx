import {
  addCalendarDays,
  EmployeeRoleOnVisit,
  PaymentRecordMethod,
  Role,
  ServiceType,
  todayInSofia,
  VisitStatus,
  type PaymentRecordMethod as PaymentRecordMethodT,
  type CreateVisitBody,
  type ServiceType as ServiceTypeT,
  type VisitItem,
} from "@ddcrm/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouteContext } from "@tanstack/react-router";
import { ArrowLeft, MapPin, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useSitesControllerGetOne } from "@/api/generated/sites/sites";
import { useUsersControllerList } from "@/api/generated/users/users";
import {
  getVisitsControllerListQueryKey,
  useVisitsControllerCancel,
  useVisitsControllerCreate,
  useVisitsControllerUpdate,
} from "@/api/generated/visits/visits";
import { isApiRequestError } from "@/api/mutator";
import { useAbility } from "@/auth/ability";
import { CheckboxGroup } from "@/components/checkbox-group";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormField } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { extractValidationFieldErrors, translateApiError } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import { enqueue, isOnline, newQueueItem } from "@/offline/offline-queue";
import { useOfflineReferenceData } from "@/offline/reference-data";
import { assistCandidates, buildVisitEmployees, leadCandidates } from "@/lib/visit-team";
import { VisitInvoiceActions } from "./-visit-invoice-actions";
import { VisitProductsPanel } from "./-visit-products-panel";

const ALL_TYPES = Object.values(ServiceType) as ServiceTypeT[];

function newMutationId(): string {
  return crypto.randomUUID();
}

export type VisitFormProps = {
  mode: "create" | "edit";
  siteId: string;
  visit?: VisitItem | null;
};

export function VisitForm({ mode, siteId, visit }: VisitFormProps) {
  const { t } = useTranslation("visits");
  const { t: tp } = useTranslation("products");
  const { t: te } = useTranslation("errors");
  const { t: to } = useTranslation("offline");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const ability = useAbility();
  const { user } = useRouteContext({ from: "/_shell" });

  const isField = user?.role === Role.FIELD;
  const canListUsers = ability.can("read", "User") || ability.can("manage", "User");

  const siteQuery = useSitesControllerGetOne(siteId, { query: { gcTime: Infinity } });
  const site = siteQuery.data?.data;
  // Warm the pickers used offline (products, monitoring points) while online.
  useOfflineReferenceData(mode === "create" ? siteId : "");
  const siteError = siteQuery.isError;

  const usersQuery = useUsersControllerList(
    { page: 1, pageSize: 100, isActive: true },
    { query: { enabled: canListUsers } },
  );
  const teamUsers = useMemo(() => usersQuery.data?.data.items ?? [], [usersQuery.data]);

  const today = todayInSofia(new Date());
  const minDate = isField ? addCalendarDays(today, -7) : undefined;

  const currentSub = site?.currentSubscription ?? null;
  const amountFromSub = currentSub != null;
  const amountReadOnly = amountFromSub && isField;

  const clientMutationId = useRef(newMutationId());

  const [visitDate, setVisitDate] = useState(visit?.visitDate ?? today);
  const [treatmentType, setTreatmentType] = useState<ServiceTypeT>(
    visit?.treatmentType ?? ServiceType.INSECT_CONTROL,
  );
  // D18: exactly one LEAD (FIELD only) + additional employees (FIELD or OFFICE).
  const initialLegacyLeadId =
    visit?.employees.find((e) => e.role === EmployeeRoleOnVisit.LEAD)?.userId ?? null;
  const [leadId, setLeadId] = useState<string | null>(() => {
    if (visit) return initialLegacyLeadId;
    return user.role === Role.FIELD ? user.id : null;
  });
  const [assistIds, setAssistIds] = useState<string[]>(() =>
    visit
      ? visit.employees.filter((e) => e.role !== EmployeeRoleOnVisit.LEAD).map((e) => e.userId)
      : [],
  );
  const [amount, setAmount] = useState(() => {
    if (visit) return String(visit.chargedAmount);
    if (currentSub) return String(currentSub.rate);
    return "";
  });
  const [rateIncludesVat, setRateIncludesVat] = useState(() => {
    if (visit) return visit.rateIncludesVat;
    if (currentSub) return currentSub.rateIncludesVat;
    return false;
  });
  const [notes, setNotes] = useState(visit?.notes ?? "");
  const [amountCollected, setAmountCollected] = useState(
    visit?.amountCollected != null ? String(visit.amountCollected) : "",
  );
  const [paymentMethod, setPaymentMethod] = useState<"" | PaymentRecordMethodT>(
    visit?.paymentMethod ?? "",
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [cancelOpen, setCancelOpen] = useState(false);
  const [dropSignatureOpen, setDropSignatureOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  // When site loads and we are creating with a subscription, copy amount/VAT.
  useEffect(() => {
    if (mode !== "create" || visit) return;
    if (!currentSub) return;
    setAmount(String(currentSub.rate));
    setRateIncludesVat(currentSub.rateIncludesVat);
  }, [mode, visit, currentSub]);

  const createMutation = useVisitsControllerCreate();
  const updateMutation = useVisitsControllerUpdate();
  const cancelMutation = useVisitsControllerCancel();

  const cancelled = visit?.status === VisitStatus.CANCELLED;
  const readOnly = cancelled;
  const collectionLocked = readOnly || (mode === "edit" && visit?.amountCollected != null);

  const leadOptions = useMemo(
    () => leadCandidates(teamUsers, initialLegacyLeadId),
    [teamUsers, initialLegacyLeadId],
  );
  const assistOptions = useMemo(
    () => assistCandidates(teamUsers, leadId),
    [teamUsers, leadId],
  );
  const employeeCount = (leadId ? 1 : 0) + assistIds.filter((id) => id !== leadId).length;

  const goBackToVisitsTab = () => {
    void navigate({
      to: "/sites",
      search: { siteId, tab: "visits" },
    });
  };

  const invalidate = async () => {
    await queryClient.invalidateQueries({
      queryKey: getVisitsControllerListQueryKey({ siteId }),
    });
  };

  const validate = (): boolean => {
    const next: Record<string, string> = {};
    if (!visitDate) next.visitDate = t("validation.dateRequired");
    if (!amountFromSub && (amount.trim() === "" || Number.isNaN(Number(amount)))) {
      next.amount = t("validation.amountRequired");
    } else if (amount.trim() !== "" && (Number.isNaN(Number(amount)) || Number(amount) < 0)) {
      next.amount = t("validation.amountInvalid");
    }
    if (canListUsers && !leadId) {
      next.employees = t("validation.leadRequired");
    }
    if (!collectionLocked) {
      const collected = amountCollected.trim();
      const hasCollected = collected !== "";
      const hasMethod = paymentMethod !== "";
      if (hasCollected !== hasMethod) {
        next.amountCollected = t("validation.collectionPair");
      } else if (
        hasCollected &&
        (Number.isNaN(Number(collected)) || Number(collected) <= 0)
      ) {
        next.amountCollected = t("validation.amountCollectedInvalid");
      }
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const buildEmployees = () => {
    if (!canListUsers) {
      // FIELD cannot list users: create → self as LEAD; edit → keep the stored team as is.
      if (visit) {
        return visit.employees.map((e) => ({ userId: e.userId, role: e.role }));
      }
      return buildVisitEmployees(user.id, []);
    }
    return buildVisitEmployees(leadId!, assistIds);
  };

  const reportFieldsChanged = () => {
    if (!visit) return false;
    if (visitDate !== visit.visitDate || treatmentType !== visit.treatmentType) return true;
    const key = (rows: { userId: string; role: string }[]) =>
      [...rows].map((row) => `${row.userId}:${row.role}`).sort().join("|");
    return key(buildEmployees()) !== key(visit.employees);
  };

  const handleSave = async (acknowledgeSignatureDrop = false) => {
    if (readOnly || !validate()) return;
    const droppingSignature =
      mode === "edit" && visit?.clientSignature != null && reportFieldsChanged();
    if (droppingSignature && !acknowledgeSignatureDrop) {
      setDropSignatureOpen(true);
      return;
    }
    try {
      if (mode === "create") {
        const body = {
          siteId,
          visitDate,
          treatmentType,
          chargedAmount: amountFromSub && isField ? undefined : Number(amount),
          rateIncludesVat: amountFromSub && isField ? undefined : rateIncludesVat,
          employees: buildEmployees(),
          notes: notes.trim() || null,
          ...(amountCollected.trim() !== "" && paymentMethod
            ? {
                amountCollected: Number(amountCollected),
                paymentMethod,
              }
            : {}),
        };
        if (!isOnline()) {
          await saveOffline(body);
          return;
        }
        try {
          await createMutation.mutateAsync({
            data: { ...body, clientMutationId: clientMutationId.current },
          });
        } catch (err) {
          // Lost connection mid-request: queue with the same key; a replay is idempotent.
          if (isApiRequestError(err) && err.status === 0) {
            await saveOffline(body);
            return;
          }
          throw err;
        }
      } else if (visit) {
        await updateMutation.mutateAsync({
          id: visit.id,
          data: {
            visitDate,
            treatmentType,
            ...(isField
              ? {}
              : {
                  chargedAmount: Number(amount),
                  rateIncludesVat,
                }),
            employees: buildEmployees(),
            notes: notes.trim() || null,
            ...(!collectionLocked && amountCollected.trim() !== "" && paymentMethod
              ? {
                  amountCollected: Number(amountCollected),
                  paymentMethod,
                }
              : {}),
          },
        });
      }
      if (droppingSignature) toast.success(tp("signature.cleared"));
      await invalidate();
      goBackToVisitsTab();
    } catch (err) {
      const apiFieldErrors = extractValidationFieldErrors(err);
      if (Object.keys(apiFieldErrors).length > 0) {
        setFieldErrors((prev) => ({ ...prev, ...apiFieldErrors }));
      }
      if (isApiRequestError(err)) {
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    }
  };

  const saveOffline = async (body: Omit<CreateVisitBody, "clientMutationId">) => {
    const item = newQueueItem(
      user.id,
      "visit",
      {
        body,
        display: { siteName: site?.name ?? "", clientName: site?.client.name ?? null },
      },
      clientMutationId.current,
    );
    await enqueue(item);
    toast.success(to("toast.visitQueued"));
    void navigate({ to: "/visits/new", search: { siteId, pending: item.id } });
  };

  const handleCancel = async () => {
    if (!visit || cancelReason.trim().length < 3) {
      toast.error(t("cancelReasonRequired"));
      return;
    }
    try {
      await cancelMutation.mutateAsync({
        id: visit.id,
        data: { cancelReason: cancelReason.trim() },
      });
      setCancelOpen(false);
      await invalidate();
      goBackToVisitsTab();
    } catch (err) {
      if (isApiRequestError(err)) {
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    }
  };

  if (siteError) {
    return (
      <div className="mx-auto max-w-lg space-y-4 py-8" data-testid="visit-site-not-found">
        <Card>
          <CardContent className="space-y-4">
            <p className="text-sm text-ink-muted">{t("siteNotFound")}</p>
            <Button variant="secondary" onClick={() => void navigate({ to: "/sites" })}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("back")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (mode === "edit" && !visit) {
    return (
      <div className="mx-auto max-w-lg space-y-4 py-8" data-testid="visit-not-found">
        <Card>
          <CardContent className="space-y-4">
            <p className="text-sm text-ink-muted">{t("notFound")}</p>
            <Button variant="secondary" onClick={() => void navigate({ to: "/sites" })}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("back")}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const saving =
    createMutation.isPending || updateMutation.isPending || cancelMutation.isPending;

  return (
    <div className="mx-auto max-w-4xl space-y-6" data-testid="visit-form">
      <PageHeader
        title={mode === "create" ? t("createTitle") : t("editTitle")}
        description={
          site ? `${site.client.name} · ${site.address}` : undefined
        }
        actions={
          <div className="flex items-center gap-2">
            {cancelled ? <StatusBadge variant="bad">{t("cancelled")}</StatusBadge> : null}
            <Button variant="secondary" onClick={goBackToVisitsTab}>
              <ArrowLeft className="size-4" aria-hidden="true" />
              {t("back")}
            </Button>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1.55fr_1fr] lg:items-start">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("sections.details")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <FormField label={t("fields.site")}>
                <Input
                  value={site?.name ?? "…"}
                  readOnly
                  disabled
                  data-testid="visit-site-name"
                />
              </FormField>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t("fields.date")} error={fieldErrors.visitDate}>
                  <DateInput
                    value={visitDate}
                    min={minDate}
                    max={today}
                    onChange={setVisitDate}
                    disabled={readOnly}
                    data-testid="visit-date"
                  />
                </FormField>

                <FormField label={t("fields.treatmentType")}>
                  <Select
                    value={treatmentType}
                    onValueChange={(v) => setTreatmentType(v as ServiceTypeT)}
                    disabled={readOnly}
                  >
                    <SelectTrigger data-testid="visit-treatment-type">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ALL_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {t(`treatmentTypes.${type}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormField>
              </div>

              <FormField label={t("fields.notes")}>
                <Textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  disabled={readOnly}
                  data-testid="visit-notes"
                />
              </FormField>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Users className="size-4 text-ink-muted" aria-hidden="true" />
                <CardTitle>{t("sections.team")}</CardTitle>
              </div>
              {canListUsers ? (
                <span className="text-xs font-medium text-ink-muted tabular-nums">
                  {t("team.selectedCount", { count: employeeCount })}
                </span>
              ) : null}
            </CardHeader>
            <CardContent className="space-y-4">
              {canListUsers ? (
                <>
                  <FormField label={t("team.lead")} error={fieldErrors.employees}>
                    <Select
                      value={leadId ?? ""}
                      onValueChange={(v) => {
                        setLeadId(v);
                        setAssistIds((ids) => ids.filter((id) => id !== v));
                      }}
                      disabled={readOnly}
                    >
                      <SelectTrigger data-testid="visit-lead" aria-label={t("team.lead")}>
                        <SelectValue placeholder={t("team.leadPlaceholder")} />
                      </SelectTrigger>
                      <SelectContent>
                        {leadOptions.map((o) => (
                          <SelectItem key={o.value} value={o.value}>
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormField>
                  <FormField label={t("team.additional")} hint={t("team.additionalHint")}>
                    <div data-testid="visit-assistants">
                      <CheckboxGroup
                        options={assistOptions}
                        value={assistIds}
                        onChange={setAssistIds}
                        disabled={readOnly}
                        searchable
                        searchPlaceholder={t("team.searchPlaceholder")}
                        emptyMessage={t("team.empty")}
                        selectedLabel={t("team.selectedCount", { count: assistIds.length })}
                      />
                    </div>
                  </FormField>
                </>
              ) : (
                <div
                  className="flex items-center justify-between rounded-lg border border-border bg-surface-muted px-3 py-2.5 text-sm text-ink"
                  data-testid="visit-employees-self"
                >
                  <span className="font-medium">{user.name}</span>
                  <span className="rounded-md bg-accent-tint px-2 py-0.5 text-xs font-medium text-accent">
                    {t("roles.LEAD")}
                  </span>
                </div>
              )}
              {!canListUsers && fieldErrors.employees ? (
                <p role="alert" className="mt-2 text-xs text-bad-ink">
                  {fieldErrors.employees}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:sticky lg:top-20">
          <Card>
            <CardHeader>
              <CardTitle>{t("sections.billing")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {site ? (
                <div className="rounded-lg border border-border/70 bg-surface-muted p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-ink">
                    <MapPin className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span className="truncate">{site.name}</span>
                  </div>
                  <p className="mt-1 truncate text-ink-muted">{site.client.name}</p>
                  <p className="mt-0.5 truncate text-ink-faint">{site.area.name}</p>
                </div>
              ) : null}

              <FormField
                label={t("fields.amount")}
                error={fieldErrors.amount}
                hint={amountFromSub ? t("fromSubscription") : undefined}
              >
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="num"
                  readOnly={amountReadOnly || readOnly}
                  disabled={amountReadOnly || readOnly}
                  data-testid="visit-amount"
                />
              </FormField>

              <FormField
                label={t("fields.amountCollected")}
                error={fieldErrors.amountCollected}
              >
                <Input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0.01"
                  value={amountCollected}
                  onChange={(e) => setAmountCollected(e.target.value)}
                  className="num"
                  readOnly={collectionLocked}
                  disabled={collectionLocked}
                  data-testid="visit-amount-collected"
                />
              </FormField>
              <FormField label={t("fields.paymentMethod")} error={fieldErrors.paymentMethod}>
                <Select
                  value={paymentMethod || "none"}
                  onValueChange={(v) =>
                    setPaymentMethod(v === "none" ? "" : (v as PaymentRecordMethodT))
                  }
                  disabled={collectionLocked}
                >
                  <SelectTrigger data-testid="visit-payment-method">
                    <SelectValue placeholder={t("fields.paymentMethodNone")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{t("fields.paymentMethodNone")}</SelectItem>
                    {Object.values(PaymentRecordMethod).map((method) => (
                      <SelectItem key={method} value={method}>
                        {t(`methods.${method}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>

              <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-surface-muted px-3 py-2.5">
                <Checkbox
                  id="visit-vat"
                  checked={rateIncludesVat}
                  onCheckedChange={(v) => setRateIncludesVat(v === true)}
                  disabled={amountReadOnly || readOnly}
                  data-testid="visit-vat"
                />
                <Label
                  htmlFor="visit-vat"
                  className={cn(
                    "cursor-pointer text-sm",
                    (amountReadOnly || readOnly) && "text-ink-muted",
                  )}
                >
                  {t("fields.rateIncludesVat")}
                </Label>
              </div>
            </CardContent>

            {!readOnly || (mode === "edit" && visit && !cancelled) ? (
              <CardFooter className="flex-col items-stretch gap-2">
                {!readOnly ? (
                  <Button
                    className="w-full"
                    onClick={() => void handleSave()}
                    disabled={saving}
                  >
                    {t("save")}
                  </Button>
                ) : null}

                {mode === "edit" && visit && !cancelled ? (
                  <Button
                    variant="ghost"
                    className="w-full text-bad-ink hover:bg-bad-bg hover:text-bad-ink"
                    onClick={() => setCancelOpen(true)}
                    disabled={saving}
                    data-testid="visit-cancel-open"
                  >
                    {t("cancelVisit")}
                  </Button>
                ) : null}
              </CardFooter>
            ) : null}
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={dropSignatureOpen}
        onOpenChange={setDropSignatureOpen}
        title={tp("signature.dropTitle")}
        description={tp("signature.dropDescription")}
        confirmLabel={tp("signature.dropConfirm")}
        onConfirm={() => {
          setDropSignatureOpen(false);
          void handleSave(true);
        }}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t("cancelTitle")}
        description={t("cancelDescription")}
        confirmLabel={t("cancelConfirm")}
        destructive
        loading={cancelMutation.isPending}
        onConfirm={() => void handleCancel()}
      >
        <FormField label={t("cancelReason")}>
          <Textarea
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            rows={3}
            data-testid="visit-cancel-reason"
          />
        </FormField>
      </ConfirmDialog>

      {mode === "edit" && visit ? (
        <div className="space-y-4" data-testid="visit-invoice-actions">
          <VisitInvoiceActions visit={visit} />
        </div>
      ) : null}

      {mode === "edit" && visit && !cancelled ? (
        <VisitProductsPanel
          visitId={visit.id}
          siteId={siteId}
          canEmailServiceReport={visit.canEmailServiceReport === true}
          defaultEmailTo={visit.clientEmail ?? null}
          clientSignature={visit.clientSignature ?? null}
        />
      ) : null}
    </div>
  );
}
