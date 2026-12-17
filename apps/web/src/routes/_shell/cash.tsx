import { normalizeMoneyInput, Role, todayInSofia } from "@ddcrm/shared";
import { createFileRoute, useRouteContext } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  useCashHandoversControllerCreate,
  useCashHandoversControllerReverse,
  useCashLedgerControllerCashLedger,
} from "@/api/generated/payments/payments";
import type { CashLedgerResponseDtoOutputEmployeesItemDaysItemEntriesItem as LedgerEntry } from "@/api/generated/model";
import { useUsersControllerList } from "@/api/generated/users/users";
import { isApiRequestError } from "@/api/mutator";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Drawer } from "@/components/drawer";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { extractValidationFieldErrors, translateApiError } from "@/lib/error-message";
import { formatIsoDate, formatMoney } from "@/lib/format";

export const Route = createFileRoute("/_shell/cash")({
  component: CashLedgerPage,
});

function CashLedgerPage() {
  const { t } = useTranslation("cash");
  const { t: te } = useTranslation("errors");
  const { user } = useRouteContext({ from: "/_shell" });
  const isOffice = user?.role === Role.ADMIN || user?.role === Role.OFFICE;
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<LedgerEntry | null>(null);

  const ledgerQuery = useCashLedgerControllerCashLedger();
  const employees = ledgerQuery.data?.data.employees ?? [];
  const selected =
    employees.find((e) => e.employeeId === selectedEmployeeId) ?? employees[0] ?? null;
  // D27: ≤ 1 reversal per handover — hide «Реверсирай» for handovers that already have one.
  const reversedIds = new Set(
    (selected?.days ?? [])
      .flatMap((d) => d.entries ?? [])
      .filter((e) => e.kind === "REVERSAL" && e.relatedHandoverId)
      .map((e) => e.relatedHandoverId as string),
  );

  return (
    <div data-testid="cash-ledger">
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          isOffice ? (
            <Button
              data-testid="cash-handover-open"
              onClick={() => setHandoverOpen(true)}
            >
              {t("handover")}
            </Button>
          ) : null
        }
      />

      {employees.length === 0 ? (
        <p className="text-sm text-ink-muted">{t("empty")}</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {employees.map((emp) => {
            return (
              <button
                key={emp.employeeId}
                type="button"
                data-testid={`cash-employee-${emp.employeeId}`}
                className={`rounded-xl border p-4 text-left shadow-[0_1px_2px_rgb(15_23_42/0.04)] transition-colors ${
                  selected?.employeeId === emp.employeeId
                    ? "border-[#14452F] bg-[#F8FAFC]"
                    : "border-[#E2E8F0] bg-[#ffffff] hover:border-[#14452F]/25 hover:bg-[#F8FAFC]/60"
                }`}
                onClick={() => setSelectedEmployeeId(emp.employeeId)}
              >
                <div className="font-medium">{emp.employeeName}</div>
                <dl className="mt-3 space-y-1 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">{t("collected")}</dt>
                    <dd className="num">{formatMoney(Number(emp.collected))}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">{t("handedOver")}</dt>
                    <dd className="num">{formatMoney(Number(emp.handedOver))}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">{t("outstanding")}</dt>
                    <dd
                      className="num"
                      data-testid={`cash-outstanding-${emp.employeeId}`}
                    >
                      {formatMoney(Number(emp.outstanding))}
                    </dd>
                  </div>
                </dl>
              </button>
            );
          })}
        </div>
      )}

      {selected ? (
        <div className="mt-8" data-testid="cash-day-detail">
          <h2 className="mb-3 type-section">
            {t("dayDetail")}
            {t("dayDetailSep")}
            {selected.employeeName}
          </h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("columns.date")}</TableHead>
                <TableHead numeric>{t("columns.collected")}</TableHead>
                <TableHead numeric>{t("columns.handedOver")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {selected.days.map((d) => (
                <Fragment key={d.date}>
                  <TableRow>
                    <TableCell className="tabular-nums">{formatIsoDate(d.date)}</TableCell>
                    <TableCell numeric className="num">
                      {formatMoney(Number(d.collected))}
                    </TableCell>
                    <TableCell numeric className="num">
                      {formatMoney(Number(d.handedOver))}
                    </TableCell>
                  </TableRow>
                  {(d.entries ?? []).map((entry) => {
                    const isReversal = entry.kind === "REVERSAL";
                    return (
                      <TableRow
                        key={entry.id}
                        data-testid={
                          isReversal ? `cash-reversal-${entry.id}` : `cash-handover-${entry.id}`
                        }
                      >
                        <TableCell className="pl-8 text-xs text-ink-muted">
                          {isReversal ? (
                            <span data-testid="cash-reversal-label">
                              {t("reversalLabel")}
                              {entry.reason ? `${t("dayDetailSep")}${entry.reason}` : ""}
                            </span>
                          ) : (
                            t("handoverEntry")
                          )}
                        </TableCell>
                        <TableCell numeric />
                        <TableCell
                          numeric
                          className={`num text-xs ${isReversal ? "text-ink-muted" : ""}`}
                        >
                          <span className="inline-flex items-center justify-end gap-2">
                            {formatMoney(Number(entry.amount))}
                            {isOffice && !isReversal && !reversedIds.has(entry.id) ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                data-testid={`cash-reverse-${entry.id}`}
                                onClick={() => setReverseTarget(entry)}
                              >
                                {t("reverse")}
                              </Button>
                            ) : null}
                          </span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}

      {isOffice ? (
        <ReverseDialog
          target={reverseTarget}
          onClose={() => setReverseTarget(null)}
          onDone={() => void ledgerQuery.refetch()}
          te={te}
          t={t}
        />
      ) : null}

      {isOffice && user ? (
        <HandoverDrawer
          open={handoverOpen}
          onOpenChange={setHandoverOpen}
          defaultReceiverId={user.id}
          employees={employees}
          onDone={() => void ledgerQuery.refetch()}
          te={te}
          t={t}
        />
      ) : null}
    </div>
  );
}

function HandoverDrawer({
  open,
  onOpenChange,
  defaultReceiverId,
  employees,
  onDone,
  t,
  te,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  defaultReceiverId: string;
  employees: Array<{ employeeId: string; outstanding: string }>;
  onDone: () => void;
  t: TFunction<"cash">;
  te: TFunction<"errors">;
}) {
  const fieldUsersQuery = useUsersControllerList({
    page: 1,
    pageSize: 100,
    role: "FIELD",
    isActive: true,
  });
  const officeUsersQuery = useUsersControllerList({
    page: 1,
    pageSize: 100,
    isActive: true,
  });
  const createMutation = useCashHandoversControllerCreate();
  const fieldUsers = fieldUsersQuery.data?.data.items ?? [];
  const receivers = useMemo(
    () =>
      (officeUsersQuery.data?.data.items ?? []).filter(
        (u) => u.role === "ADMIN" || u.role === "OFFICE",
      ),
    [officeUsersQuery.data],
  );

  const [employeeId, setEmployeeId] = useState("");
  const [amount, setAmount] = useState("");
  const [handedOverAt, setHandedOverAt] = useState(todayInSofia(new Date()));
  const [receivedByUserId, setReceivedByUserId] = useState(defaultReceiverId);
  const [notes, setNotes] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);

  const selectedOutstanding = employees.find((e) => e.employeeId === employeeId)?.outstanding;

  async function handleSave() {
    setFieldError(null);
    if (!employeeId) {
      setFieldError(t("employeeRequired"));
      return;
    }
    if (!receivedByUserId) {
      setFieldError(t("receivedByRequired"));
      return;
    }
    const normalizedAmount = normalizeMoneyInput(amount);
    if (!/^\d+(\.\d{1,2})?$/.test(normalizedAmount) || !(Number(normalizedAmount) > 0)) {
      setFieldError(t("amountInvalid"));
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(handedOverAt)) {
      setFieldError(t("dateInvalid"));
      return;
    }
    try {
      await createMutation.mutateAsync({
        data: {
          employeeId,
          amount: normalizedAmount,
          handedOverAt,
          receivedByUserId,
          notes: notes || null,
        },
      });
      toast.success(t("handoverSuccess"));
      onOpenChange(false);
      onDone();
    } catch (error) {
      const fields = extractValidationFieldErrors(error);
      if (fields.amount) {
        setFieldError(t("amountInvalid"));
        return;
      }
      if (fields.employeeId) {
        setFieldError(t("employeeRequired"));
        return;
      }
      if (fields.handedOverAt) {
        setFieldError(t("dateInvalid"));
        return;
      }
      if (fields.receivedByUserId) {
        setFieldError(t("receivedByRequired"));
        return;
      }
      if (isApiRequestError(error) && (error.status === 400 || error.status === 422)) {
        setFieldError(translateApiError(te, error.code));
        return;
      }
      toast.error(
        isApiRequestError(error) ? translateApiError(te, error.code) : te("unknown"),
      );
    }
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange} title={t("handoverTitle")}>
      <div className="space-y-4 p-4">
        <div className="space-y-1">
          <Label>{t("fields.employee")}</Label>
          <Select value={employeeId || undefined} onValueChange={setEmployeeId}>
            <SelectTrigger data-testid="handover-employee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {fieldUsers.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="handover-amount">{t("fields.amount")}</Label>
          <Input
            id="handover-amount"
            data-testid="handover-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            aria-invalid={fieldError ? true : undefined}
          />
          {selectedOutstanding != null ? (
            <p className="text-xs text-ink-muted" data-testid="handover-outstanding-hint">
              {t("outstandingHint", { amount: formatMoney(Number(selectedOutstanding)) })}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          <Label htmlFor="handover-date">{t("fields.handedOverAt")}</Label>
          <DateInput
            id="handover-date"
            value={handedOverAt}
            onChange={setHandedOverAt}
          />
        </div>
        <div className="space-y-1">
          <Label>{t("fields.receivedBy")}</Label>
          <Select
            value={receivedByUserId || undefined}
            onValueChange={setReceivedByUserId}
          >
            <SelectTrigger data-testid="handover-received-by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={defaultReceiverId}>{t("emDash")}</SelectItem>
              {receivers.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="handover-notes">{t("fields.notes")}</Label>
          <Input
            id="handover-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {fieldError ? (
          <p role="alert" className="text-sm text-bad-ink" data-testid="handover-field-error">
            {fieldError}
          </p>
        ) : null}
        <Button
          className="w-full"
          data-testid="handover-save"
          disabled={!employeeId || !amount || createMutation.isPending}
          onClick={() => void handleSave()}
        >
          {t("saveHandover")}
        </Button>
      </div>
    </Drawer>
  );
}

/** D27: reverse one handover — amount (default = original, partial allowed) + mandatory reason. */
function ReverseDialog({
  target,
  onClose,
  onDone,
  t,
  te,
}: {
  target: LedgerEntry | null;
  onClose: () => void;
  onDone: () => void;
  t: TFunction<"cash">;
  te: TFunction<"errors">;
}) {
  const reverseMutation = useCashHandoversControllerReverse();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [lastTargetId, setLastTargetId] = useState<string | null>(null);

  // Reset the form whenever a different handover is opened (default amount = original).
  if (target && target.id !== lastTargetId) {
    setLastTargetId(target.id);
    setAmount(target.amount);
    setReason("");
    setError(null);
  }

  async function handleConfirm() {
    if (!target) return;
    const value = Number(amount.replace(",", "."));
    if (!Number.isFinite(value) || value <= 0 || value > Number(target.amount)) {
      setError(t("reverseAmountInvalid", { max: formatMoney(Number(target.amount)) }));
      return;
    }
    if (reason.trim().length < 3) {
      setError(t("reverseReasonRequired"));
      return;
    }
    try {
      await reverseMutation.mutateAsync({
        id: target.id,
        data: { amount: value.toFixed(2), reason: reason.trim() },
      });
      toast.success(t("reverseSuccess"));
      onClose();
      onDone();
    } catch (err) {
      toast.error(isApiRequestError(err) ? translateApiError(te, err.code) : te("unknown"));
    }
  }

  return (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) {
          setLastTargetId(null);
          onClose();
        }
      }}
      title={t("reverseTitle")}
      description={t("reverseDescription", {
        amount: target ? formatMoney(Number(target.amount)) : "",
      })}
      confirmLabel={t("reverseConfirm")}
      loading={reverseMutation.isPending}
      onConfirm={() => void handleConfirm()}
    >
      <div className="space-y-3" data-testid="cash-reverse-dialog">
        <div className="space-y-1">
          <Label htmlFor="reverse-amount">{t("fields.amount")}</Label>
          <Input
            id="reverse-amount"
            data-testid="reverse-amount"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="reverse-reason">{t("fields.reason")}</Label>
          <Input
            id="reverse-reason"
            data-testid="reverse-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-bad-ink" data-testid="reverse-error">
            {error}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
