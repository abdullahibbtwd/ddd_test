import { computeInvoiceDisplayStatus, InvoiceStatus, Role } from "@ddcrm/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useRouteContext } from "@tanstack/react-router";
import {
  Banknote,
  Building2,
  CalendarDays,
  CreditCard,
  Landmark,
  Mail,
  ReceiptText,
  Wallet,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  getInvoicesControllerGetOneQueryKey,
  getInvoicesControllerListQueryKey,
  useInvoicesControllerCancel,
  useInvoicesControllerGetOne,
  useInvoicesControllerIssue,
  useInvoicesControllerUpdate,
} from "@/api/generated/invoices/invoices";
import {
  useInvoicePaymentsControllerListPayments,
  useInvoicePaymentsControllerReminderEvents,
  useInvoicePaymentsControllerSendReminder,
} from "@/api/generated/payments/payments";
import {
  downloadInvoicePdfUrl,
  listInvoiceEmailEvents,
  sendInvoiceEmail,
} from "@/api/invoices-documents";
import type { PaymentLinkResultDtoOutput } from "@/api/generated/model";
import { isApiRequestError } from "@/api/mutator";
import {
  ActionMenu,
  ActionMenuItem,
  ActionMenuSeparator,
} from "@/components/action-menu";
import { invoiceStatusVariant } from "@/lib/invoice-status-variant";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { translateApiError } from "@/lib/error-message";
import { cn } from "@/lib/utils";
import { formatIsoDate, formatMoney } from "@/lib/format";
import { InvoiceForm, type InvoiceFormValues } from "./-invoice-form";
import { InvoicePaymentDrawer } from "./-invoice-payment-drawer";
import {
  InvoicePaymentLinkDialog,
  InvoicePaymentLinkPanel,
} from "./-invoice-payment-link";
import { EposCardPayment } from "./-epos-payment";
import { Field, HistoryList, SummaryRow } from "./-invoice-detail-parts";
import { useInvoicePaymentLinkControllerPaymentLinkStatus } from "@/api/generated/mypos/mypos";
import { InvoiceStatusBanner } from "./-invoice-status-banner";

export const Route = createFileRoute("/_shell/invoices_/$id")({
  component: InvoiceDetailPage,
});

function InvoiceDetailPage() {
  const { id } = Route.useParams();
  const { user } = useRouteContext({ from: "/_shell" });
  const isAdmin = user?.role === Role.ADMIN;
  const isOfficeStaff = user?.role === Role.ADMIN || user?.role === Role.OFFICE;
  const { t } = useTranslation("invoices");
  const { t: te } = useTranslation("errors");
  const queryClient = useQueryClient();
  const [issueOpen, setIssueOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState("");
  // Default on: the e-mail carries a "Pay online" button to the customer pay page.
  const [emailIncludeLink, setEmailIncludeLink] = useState(true);
  // D20: below 1000px only description + amount are shown; this reveals qty / unit / VAT.
  const [showLineDetails, setShowLineDetails] = useState(false);
  const [emailQueuedJob, setEmailQueuedJob] = useState<string | null>(null);
  const [issuedBanner, setIssuedBanner] = useState<string | null>(null);
  const [issueError, setIssueError] = useState<string | null>(null);
  const [emailSending, setEmailSending] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentLinkOpen, setPaymentLinkOpen] = useState(false);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderForce, setReminderForce] = useState(false);
  // Signed myPOS form from this session's "send payment link" (never persisted).
  const [paymentLink, setPaymentLink] = useState<PaymentLinkResultDtoOutput | null>(null);
  const [editingIssued, setEditingIssued] = useState(false);
  const { t: tp } = useTranslation("payments");

  const detailQuery = useInvoicesControllerGetOne(id);
  const invoice = detailQuery.data?.data;
  const updateMutation = useInvoicesControllerUpdate();
  const issueMutation = useInvoicesControllerIssue();
  const cancelMutation = useInvoicesControllerCancel();
  const reminderMutation = useInvoicePaymentsControllerSendReminder();

  const issuedLike =
    !!invoice &&
    (invoice.status === InvoiceStatus.ISSUED ||
      invoice.status === InvoiceStatus.CANCELLED ||
      invoice.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE);

  const canOfferPayLink =
    isOfficeStaff &&
    invoice?.status === InvoiceStatus.ISSUED &&
    invoice.documentType === "INVOICE";
  const payLinkStatusQuery = useInvoicePaymentLinkControllerPaymentLinkStatus(id, {
    query: { enabled: canOfferPayLink },
  });
  const payLinkStatus = payLinkStatusQuery.data?.data;
  const emailLinkAvailable =
    canOfferPayLink && !!payLinkStatus?.gatewayConfigured && Number(payLinkStatus.outstanding) > 0;

  const emailEventsQuery = useQuery({
    queryKey: ["invoice-email-events", id],
    queryFn: async () => (await listInvoiceEmailEvents(id)).data,
    enabled: issuedLike,
  });

  const paymentsQuery = useInvoicePaymentsControllerListPayments(id, {
    query: { enabled: issuedLike && invoice?.documentType === "INVOICE" },
  });

  const reminderEventsQuery = useInvoicePaymentsControllerReminderEvents(id, {
    query: { enabled: issuedLike && invoice?.documentType === "INVOICE" },
  });

  async function invalidate() {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: getInvoicesControllerGetOneQueryKey(id),
      }),
      queryClient.invalidateQueries({ queryKey: getInvoicesControllerListQueryKey() }),
      queryClient.invalidateQueries({ queryKey: ["invoice-email-events", id] }),
      queryClient.invalidateQueries({ queryKey: [`/api/invoices/${id}/payments`] }),
      queryClient.invalidateQueries({
        queryKey: [`/api/invoices/${id}/reminder-events`],
      }),
    ]);
  }

  useEffect(() => {
    setEditingIssued(false);
  }, [id]);

  const handlePaymentLinkPaid = useCallback(() => {
    void Promise.all([
      queryClient.invalidateQueries({
        queryKey: getInvoicesControllerGetOneQueryKey(id),
      }),
      queryClient.invalidateQueries({ queryKey: getInvoicesControllerListQueryKey() }),
      queryClient.invalidateQueries({ queryKey: [`/api/invoices/${id}/payments`] }),
    ]);
  }, [queryClient, id]);

  async function handleSave(values: InvoiceFormValues) {
    try {
      await updateMutation.mutateAsync({
        id,
        data: {
          clientId: values.clientId,
          visitIds: values.visitIds,
          lines: values.lines
            .filter((line) => line.description.trim().length > 0)
            .map((line) => ({
              description: line.description.trim(),
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              vatRate: line.vatRate,
              vatBasis:
                Number(line.vatRate) === 0 && line.vatBasis ? line.vatBasis : null,
            })),
          notes: values.notes.trim() ? values.notes.trim() : null,
        },
      });
      await invalidate();
      setEditingIssued(false);
      toast.success(
        invoice?.status === InvoiceStatus.ISSUED ? t("savedIssued") : t("saveDraft"),
      );
    } catch (err) {
      if (isApiRequestError(err)) {
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    }
  }

  async function handleIssue() {
    setIssueError(null);
    try {
      const res = await issueMutation.mutateAsync({ id });
      setIssueOpen(false);
      await invalidate();
      const display = res.data.number ?? "";
      setIssuedBanner(display);
      toast.success(t("issuedSuccess", { number: display }));
    } catch (err) {
      if (isApiRequestError(err)) {
        if (err.code === "VAT_BASIS_REQUIRED" || err.code === "COMPANY_PROFILE_NOT_SET") {
          // Actionable validation errors: show inline next to the Issue button.
          setIssueOpen(false);
          setIssueError(translateApiError(te, err.code));
          return;
        }
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    }
  }

  async function handleCancelInvoice() {
    const trimmed = cancelReason.trim();
    if (trimmed.length < 3) {
      setCancelError(t("cancelReasonRequired"));
      return;
    }
    setCancelError(null);
    try {
      await cancelMutation.mutateAsync({ id, data: { reason: trimmed } });
      setCancelOpen(false);
      setCancelReason("");
      await invalidate();
      toast.success(t("cancelledSuccess"));
    } catch (err) {
      if (isApiRequestError(err)) {
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    }
  }

  async function handleSendEmail() {
    setEmailSending(true);
    try {
      const res = await sendInvoiceEmail(id, {
        to: emailTo.trim() || undefined,
        ...(emailLinkAvailable ? { includePaymentLink: emailIncludeLink } : {}),
      });
      setEmailOpen(false);
      setEmailQueuedJob(res.data.jobId);
      await invalidate();
      toast.success(t("emailQueued", { jobId: res.data.jobId }));
    } catch (err) {
      if (isApiRequestError(err)) {
        toast.error(translateApiError(te, err.code));
      } else {
        toast.error(te("unknown"));
      }
    } finally {
      setEmailSending(false);
    }
  }

  if (detailQuery.isLoading) {
    return <p className="text-sm text-ink-muted">{t("empty")}</p>;
  }

  if (detailQuery.isError || !invoice) {
    return (
      <div>
        <PageHeader title={t("detailTitle")} />
        <p className="text-sm text-ink-muted">{te("INVOICE_NOT_FOUND")}</p>
        <Button asChild variant="secondary" className="mt-4">
          <Link to="/invoices">{t("back")}</Link>
        </Button>
      </div>
    );
  }

  const isLegalDocument =
    invoice.status === InvoiceStatus.ISSUED ||
    invoice.status === InvoiceStatus.CANCELLED ||
    invoice.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE;

  if (
    editingIssued &&
    isAdmin &&
    invoice.status === InvoiceStatus.ISSUED
  ) {
    return (
      <div data-testid="invoice-issued-edit">
        <PageHeader
          title={
            <span className="font-mono text-3xl tracking-tight">
              {invoice.number ?? t("draftLabel")}
            </span>
          }
          description={<StatusBadge variant="neutral">{t("status.ISSUED")}</StatusBadge>}
          actions={
            <Button asChild variant="secondary">
              <Link to="/invoices">{t("back")}</Link>
            </Button>
          }
        />
        <InvoiceForm
          key={invoice.updatedAt}
          mode="edit"
          initial={invoice}
          saving={updateMutation.isPending}
          primaryLabel={t("saveIssued")}
          onSubmit={handleSave}
          secondaryAction={
            <Button
              type="button"
              variant="secondary"
              data-testid="invoice-edit-cancel"
              onClick={() => setEditingIssued(false)}
            >
              {t("discardIssuedEdit")}
            </Button>
          }
        />
      </div>
    );
  }

  if (isLegalDocument) {
    const snapshot = invoice.snapshot;
    const issuedDate = invoice.issuedAt
      ? formatIsoDate(invoice.issuedAt.slice(0, 10))
      : t("emDash");
    const displayStatus = computeInvoiceDisplayStatus({
      status: invoice.status,
      grossAmount: invoice.grossAmount,
      outstanding: invoice.outstanding ?? paymentsQuery.data?.data.outstanding,
    });
    const statusVariant = invoiceStatusVariant(displayStatus);
    const paymentItems = paymentsQuery.data?.data.items ?? [];
    const paidTotal = (
      Math.round(paymentItems.reduce((sum, p) => sum + Number(p.amount) * 100, 0)) / 100
    ).toFixed(2);
    const lastPaymentDate =
      paymentItems
        .map((p) => p.paidAt.slice(0, 10))
        .sort()
        .at(-1) ?? null;
    const detailCell = showLineDetails ? "" : "max-[999px]:hidden";
    const outstandingAmount =
      invoice.outstanding ?? paymentsQuery.data?.data.outstanding ?? invoice.grossAmount;
    const grossNumber = Number(invoice.grossAmount);
    const paidPercent =
      grossNumber > 0
        ? Math.max(0, Math.min(100, Math.round((Number(paidTotal) / grossNumber) * 100)))
        : 0;
    const canCollectPayment =
      invoice.status === InvoiceStatus.ISSUED && invoice.documentType === "INVOICE";

    return (
      <div data-testid="invoice-issued">
        <PageHeader
          className="max-[999px]:flex-col max-[999px]:items-stretch [&>div:last-child]:max-[999px]:w-full"
          title={
            <span className="font-mono text-3xl tracking-tight">
              {invoice.number ?? t("draftLabel")}
            </span>
          }
          description={
            <StatusBadge
              variant={statusVariant}
              size="lg"
              data-testid="invoice-detail-status"
            >
              {t(`status.${displayStatus}`)}
            </StatusBadge>
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                asChild
                variant={canCollectPayment ? "secondary" : "primary"}
                data-testid="invoice-pdf-original"
              >
                <a href={downloadInvoicePdfUrl(id, false)}>{t("downloadPdf")}</a>
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="invoice-email-open"
                onClick={() => {
                  setEmailTo(snapshot?.email ?? "");
                  setEmailOpen(true);
                }}
              >
                {t("sendEmail")}
              </Button>
              {isAdmin && invoice.status === InvoiceStatus.ISSUED ? (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="invoice-edit-open"
                  onClick={() => setEditingIssued(true)}
                >
                  {t("editIssued")}
                </Button>
              ) : null}
              {canCollectPayment ? (
                <EposCardPayment
                  invoiceId={id}
                  mode="button"
                  canStart={outstandingAmount !== "0.00"}
                />
              ) : null}
              {canCollectPayment ? (
                <ActionMenu
                  label={t("menuPayment")}
                  variant="primary"
                  triggerTestId="invoice-menu-payment"
                >
                  <ActionMenuItem
                    data-testid="invoice-add-payment"
                    onSelect={() => setPaymentOpen(true)}
                  >
                    {tp("addPayment")}
                  </ActionMenuItem>
                  {isOfficeStaff && outstandingAmount !== "0.00" ? (
                    <ActionMenuItem
                      data-testid="invoice-payment-link-open"
                      onSelect={() => setPaymentLinkOpen(true)}
                    >
                      {tp("paymentLink.open")}
                    </ActionMenuItem>
                  ) : null}
                  <ActionMenuItem
                    data-testid="invoice-send-reminder"
                    onSelect={() => {
                      setReminderForce(false);
                      setReminderOpen(true);
                    }}
                  >
                    {tp("sendReminder")}
                  </ActionMenuItem>
                </ActionMenu>
              ) : null}
              <ActionMenu label={t("menuMore")} triggerTestId="invoice-menu-more">
                <ActionMenuItem asChild data-testid="invoice-pdf-copy">
                  <a href={downloadInvoicePdfUrl(id, true)}>{t("downloadCopy")}</a>
                </ActionMenuItem>
                {canCollectPayment ? (
                  <>
                    <ActionMenuItem asChild data-testid="invoice-credit-note">
                      <Link to="/invoices/$id/credit-note" params={{ id }}>
                        {t("creditNote")}
                      </Link>
                    </ActionMenuItem>
                    <ActionMenuItem asChild data-testid="invoice-debit-note">
                      <Link to="/invoices/$id/debit-note" params={{ id }}>
                        {t("debitNote")}
                      </Link>
                    </ActionMenuItem>
                    {isAdmin ? (
                      <>
                        <ActionMenuSeparator />
                        <ActionMenuItem
                          tone="danger"
                          data-testid="invoice-cancel-open"
                          onSelect={() => {
                            setCancelReason("");
                            setCancelError(null);
                            setCancelOpen(true);
                          }}
                        >
                          {t("cancel")}
                        </ActionMenuItem>
                      </>
                    ) : null}
                  </>
                ) : null}
              </ActionMenu>
              <Button asChild variant="ghost">
                <Link to="/invoices">{t("back")}</Link>
              </Button>
            </div>
          }
        />

        {invoice.documentType === "INVOICE" ? (
          <InvoiceStatusBanner
            display={displayStatus}
            outstanding={outstandingAmount}
            paidTotal={paidTotal}
            lastPaymentDate={lastPaymentDate}
            dueDate={invoice.dueDate}
          />
        ) : null}

        {invoice.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE &&
        invoice.creditNote ? (
          <p
            className="mb-4 text-sm text-ink-muted"
            data-testid="invoice-cancelled-banner"
          >
            {t("cancelledBanner", {
              number: invoice.creditNote.number,
              date: formatIsoDate(invoice.creditNote.issuedAt.slice(0, 10)),
            })}
          </p>
        ) : null}

        {invoice.status === InvoiceStatus.CANCELLED ? (
          <div
            className="mb-4 rounded-lg border border-bad-ink/30 bg-bad-bg px-4 py-3 text-sm text-bad-ink"
            data-testid="invoice-cancelled-direct-banner"
          >
            {t("cancelledDirectBanner", { reason: invoice.cancelReason ?? t("emDash") })}
          </div>
        ) : null}

        {(issuedBanner || emailQueuedJob) && (
          <div className="mb-4 space-y-1 text-sm text-ink-muted">
            {issuedBanner ? (
              <p data-testid="invoice-issued-banner">
                {t("issuedSuccess", { number: issuedBanner })}
              </p>
            ) : null}
            {emailQueuedJob ? (
              <p data-testid="invoice-email-queued">
                {t("emailQueued", { jobId: emailQueuedJob })}
              </p>
            ) : null}
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
          {/* Side column: DOM-first so it leads on phones, pinned right on desktop. */}
          <aside className="space-y-5 lg:col-start-2 lg:row-start-1">
            <Card data-testid="invoice-summary-card">
              <CardHeader>
                <CardTitle>{t("summary.title")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="num text-3xl font-semibold tracking-tight text-ink">
                  {formatMoney(Number(invoice.grossAmount))}
                </p>
                <dl className="space-y-1.5">
                  <SummaryRow
                    label={t("fields.net")}
                    value={formatMoney(Number(invoice.netAmount))}
                  />
                  <SummaryRow
                    label={t("fields.vat")}
                    value={formatMoney(Number(invoice.vatAmount))}
                  />
                </dl>
                {invoice.documentType === "INVOICE" ? (
                  <>
                    <div className="border-t border-border/70 pt-3">
                      <div
                        className="h-2 overflow-hidden rounded-full bg-neutral-bg"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={paidPercent}
                        aria-label={t("summary.progress", { percent: paidPercent })}
                      >
                        <div
                          className="h-full rounded-full bg-paid-bg transition-[width]"
                          style={{ width: `${paidPercent}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-xs text-ink-muted">
                        {t("summary.progress", { percent: paidPercent })}
                      </p>
                    </div>
                    <dl className="space-y-1.5">
                      <SummaryRow
                        label={t("summary.paid")}
                        value={formatMoney(Number(paidTotal))}
                        tone="paid"
                      />
                      <SummaryRow
                        label={t("summary.outstanding")}
                        value={formatMoney(Number(outstandingAmount))}
                        tone={Number(outstandingAmount) > 0 ? "due" : "muted"}
                        strong
                      />
                    </dl>
                  </>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Building2 className="size-4 text-ink-muted" aria-hidden="true" />
                  {t("issued.client")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="mb-3 text-base font-semibold text-ink">
                  {snapshot?.legalName ?? t("emDash")}
                </p>
                <dl className="space-y-2.5 text-sm">
                  <Field label={t("issued.eik")} mono>
                    {snapshot?.eik || t("emDash")}
                  </Field>
                  <Field label={t("issued.vatNumber")} mono>
                    {snapshot?.vatNumber || t("emDash")}
                  </Field>
                  <Field label={t("issued.address")}>
                    {snapshot?.registeredAddress || t("emDash")}
                  </Field>
                  <Field label={t("issued.representative")}>
                    {snapshot?.legalRepresentative || t("emDash")}
                  </Field>
                  <Field label={t("issued.email")}>
                    {snapshot?.email || t("emDash")}
                  </Field>
                </dl>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CalendarDays className="size-4 text-ink-muted" aria-hidden="true" />
                  {t("cards.document")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="space-y-2.5 text-sm">
                  <Field label={t("issued.issuedAt")}>{issuedDate}</Field>
                  {invoice.dueDate ? (
                    <Field label={tp("dueDate")}>{formatIsoDate(invoice.dueDate)}</Field>
                  ) : null}
                  <Field label={t("issued.issuedBy")}>
                    {invoice.issuedByName ?? t("emDash")}
                  </Field>
                </dl>
              </CardContent>
            </Card>
          </aside>

          <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-start-1">
            <Card className="overflow-hidden">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ReceiptText className="size-4 text-ink-muted" aria-hidden="true" />
                  {t("issued.lines")}
                </CardTitle>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-[1000px]:hidden"
                  aria-expanded={showLineDetails}
                  data-testid="invoice-lines-details-toggle"
                  onClick={() => setShowLineDetails((v) => !v)}
                >
                  {showLineDetails ? t("issued.hideDetails") : t("issued.showDetails")}
                </Button>
              </CardHeader>
              <Table containerClassName="rounded-none border-0 shadow-none">
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("fields.description")}</TableHead>
                    <TableHead numeric className={detailCell}>
                      {t("fields.quantity")}
                    </TableHead>
                    <TableHead numeric className={detailCell}>
                      {t("fields.unitPrice")}
                    </TableHead>
                    <TableHead numeric className={detailCell}>
                      {t("fields.vatRate")}
                    </TableHead>
                    <TableHead numeric>{t("fields.lineTotal")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {invoice.lines.map((line) => (
                    <TableRow key={line.id}>
                      <TableCell className="whitespace-normal font-medium text-ink">
                        {line.description}
                        {Number(line.vatRate) === 0 && line.vatBasis ? (
                          <div className="mt-0.5 text-xs font-normal text-ink-muted">
                            {line.vatBasis}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell numeric className={cn("num", detailCell)}>
                        {line.quantity}
                      </TableCell>
                      <TableCell numeric className={cn("num", detailCell)}>
                        {formatMoney(Number(line.unitPrice))}
                      </TableCell>
                      <TableCell numeric className={cn("num", detailCell)}>
                        {line.vatRate}
                        {t("percentSuffix")}
                      </TableCell>
                      <TableCell numeric className="num font-medium text-ink">
                        {formatMoney(Number(line.lineTotal))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <CardFooter className="justify-end">
                <dl className="w-full max-w-xs space-y-1 text-sm">
                  <SummaryRow
                    label={t("fields.net")}
                    value={formatMoney(Number(invoice.netAmount))}
                  />
                  <SummaryRow
                    label={t("fields.vat")}
                    value={formatMoney(Number(invoice.vatAmount))}
                  />
                  <div className="flex items-baseline justify-between gap-6 border-t border-border/70 pt-2 text-base font-semibold text-ink">
                    <dt>{t("fields.gross")}</dt>
                    <dd className="num">{formatMoney(Number(invoice.grossAmount))}</dd>
                  </div>
                </dl>
              </CardFooter>
            </Card>

            {invoice.documentType === "INVOICE" ? (
              <Card data-testid="invoice-payments-section">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Wallet className="size-4 text-ink-muted" aria-hidden="true" />
                    {tp("sectionTitle")}
                  </CardTitle>
                  <p
                    className={cn(
                      "text-sm font-medium",
                      displayStatus === "PAID" ? "text-paid-bg" : "text-ink-muted",
                    )}
                    data-testid="invoice-outstanding-line"
                  >
                    {(invoice.outstanding ?? paymentsQuery.data?.data.outstanding) ===
                    "0.00"
                      ? tp("paidLabel")
                      : t("outstandingRemaining", {
                          amount: formatMoney(Number(outstandingAmount)),
                        })}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  {canCollectPayment ? (
                    <EposCardPayment
                      invoiceId={id}
                      mode="status"
                      canStart={outstandingAmount !== "0.00"}
                      onPaid={handlePaymentLinkPaid}
                    />
                  ) : null}
                  {isOfficeStaff && invoice.status === InvoiceStatus.ISSUED ? (
                    <InvoicePaymentLinkPanel
                      invoiceId={id}
                      result={paymentLink}
                      onPaid={handlePaymentLinkPaid}
                    />
                  ) : null}

                  {(invoice.creditNotes?.length ?? 0) > 0 ? (
                    <div data-testid="invoice-credit-notes">
                      <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-ink-muted uppercase">
                        {t("creditNotesList")}
                      </h3>
                      <ul className="space-y-1 text-sm">
                        {invoice.creditNotes?.map((cn) => (
                          <li key={cn.id} data-testid={`invoice-credit-note-${cn.id}`}>
                            <Link
                              to="/invoices/$id"
                              params={{ id: cn.id }}
                              className="text-accent hover:underline"
                            >
                              {t("creditNoteListItem", {
                                number: cn.number ?? t("emDash"),
                                date: formatIsoDate(cn.createdAt.slice(0, 10)),
                                amount: formatMoney(Number(cn.grossAmount)),
                              })}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {paymentItems.length === 0 ? (
                    <p className="text-sm text-ink-muted">{tp("listEmpty")}</p>
                  ) : (
                    <ul className="divide-y divide-border/70">
                      {paymentItems.map((p) => {
                        const MethodIcon =
                          p.method === "CARD"
                            ? CreditCard
                            : p.method === "CASH"
                              ? Banknote
                              : Landmark;
                        const extra = [p.collectedByName, p.notes]
                          .filter(Boolean)
                          .join(t("metaSep"));
                        return (
                          <li
                            key={p.id}
                            className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                            data-testid={`payment-row-${p.id}`}
                          >
                            <div className="flex min-w-0 items-start gap-3">
                              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-paid-bg-soft text-paid-bg">
                                <MethodIcon className="size-4" aria-hidden="true" />
                              </span>
                              <div className="min-w-0 text-sm">
                                <p className="font-medium text-ink">
                                  {tp(`method.${p.method}`)}
                                  <span className="font-normal text-ink-muted">
                                    {t("metaSep")}
                                    {formatIsoDate(p.paidAt)}
                                  </span>
                                </p>
                                {extra ? (
                                  <p className="break-words text-xs text-ink-muted">
                                    {extra}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                            <span className="num shrink-0 text-sm font-semibold text-paid-bg">
                              {formatMoney(Number(p.amount))}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Mail className="size-4 text-ink-muted" aria-hidden="true" />
                  {t("cards.history")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {invoice.documentType === "INVOICE" ? (
                  <HistoryList
                    title={tp("reminderHistory")}
                    emptyLabel={tp("reminderHistoryEmpty")}
                    testId="invoice-reminder-history"
                    items={(reminderEventsQuery.data?.data.items ?? []).map((ev) => ({
                      id: ev.id,
                      sentAt: ev.sentAt,
                      failedAt: ev.failedAt,
                      createdAt: ev.createdAt,
                      toAddress: ev.toAddress,
                    }))}
                  />
                ) : null}
                <HistoryList
                  title={t("emailHistory")}
                  emptyLabel={t("emailHistoryEmpty")}
                  testId="invoice-email-history"
                  items={(emailEventsQuery.data?.items ?? []).map((ev) => ({
                    id: ev.id,
                    sentAt: ev.sentAt,
                    failedAt: ev.failedAt,
                    createdAt: ev.createdAt,
                    toAddress: ev.toAddress,
                    error: ev.error,
                  }))}
                />
              </CardContent>
            </Card>
          </div>
        </div>

        <ConfirmDialog
          open={emailOpen}
          onOpenChange={setEmailOpen}
          title={t("sendEmailTitle")}
          description={t("sendEmailDescription")}
          confirmLabel={t("sendEmailConfirm")}
          onConfirm={() => void handleSendEmail()}
          loading={emailSending}
        >
          <div className="space-y-2">
            <Label htmlFor="invoice-email-to">{t("sendEmailTo")}</Label>
            <Input
              id="invoice-email-to"
              type="email"
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
              data-testid="invoice-email-to"
            />
            {emailLinkAvailable ? (
              <label
                className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/80 bg-surface-muted px-3 py-2.5"
                htmlFor="invoice-email-include-link"
              >
                <Checkbox
                  id="invoice-email-include-link"
                  checked={emailIncludeLink}
                  onCheckedChange={(v) => setEmailIncludeLink(v === true)}
                  data-testid="invoice-email-include-link"
                  className="mt-0.5"
                />
                <span className="text-sm">
                  <span className="font-medium text-ink">{tp("paymentLink.emailOption")}</span>
                  <span className="mt-0.5 block text-xs text-ink-muted">
                    {tp("paymentLink.emailOptionHint")}
                  </span>
                </span>
              </label>
            ) : null}
          </div>
        </ConfirmDialog>

        <InvoicePaymentLinkDialog
          open={paymentLinkOpen}
          onOpenChange={setPaymentLinkOpen}
          invoiceId={id}
          outstanding={outstandingAmount}
          clientEmail={snapshot?.email}
          onCreated={setPaymentLink}
        />

        <InvoicePaymentDrawer
          invoiceId={id}
          open={paymentOpen}
          onOpenChange={setPaymentOpen}
          onDone={() => void invalidate()}
        />

        <ConfirmDialog
          open={reminderOpen}
          onOpenChange={setReminderOpen}
          title={tp("reminderTitle")}
          description={tp("reminderDescription")}
          confirmLabel={tp("reminderConfirm")}
          loading={reminderMutation.isPending}
          onConfirm={() => {
            void (async () => {
              try {
                await reminderMutation.mutateAsync({
                  id,
                  data: { force: reminderForce || undefined },
                });
                toast.success(tp("reminderQueued"));
                setReminderOpen(false);
                await invalidate();
              } catch (error) {
                toast.error(
                  isApiRequestError(error)
                    ? translateApiError(te, error.code)
                    : te("unknown"),
                );
              }
            })();
          }}
        >
          <label className="flex items-center gap-2 text-sm" data-testid="reminder-force">
            <input
              type="checkbox"
              checked={reminderForce}
              onChange={(e) => setReminderForce(e.target.checked)}
            />
            {tp("reminderForce")}
          </label>
        </ConfirmDialog>

        <ConfirmDialog
          open={cancelOpen}
          onOpenChange={setCancelOpen}
          title={t("cancelTitle")}
          description={t("cancelDescription")}
          confirmLabel={t("cancelConfirm")}
          destructive
          loading={cancelMutation.isPending}
          onConfirm={() => void handleCancelInvoice()}
        >
          <div className="space-y-2">
            <Label htmlFor="invoice-cancel-reason">{t("cancelReasonLabel")}</Label>
            <Textarea
              id="invoice-cancel-reason"
              rows={3}
              value={cancelReason}
              aria-invalid={cancelError ? true : undefined}
              onChange={(e) => {
                setCancelReason(e.target.value);
                if (cancelError) setCancelError(null);
              }}
              data-testid="invoice-cancel-reason"
            />
            {cancelError ? (
              <p role="alert" className="text-xs text-bad-ink">
                {cancelError}
              </p>
            ) : null}
          </div>
        </ConfirmDialog>
      </div>
    );
  }

  return (
    <div data-testid="invoice-draft">
      <PageHeader
        title={t("draftLabel")}
        description={<StatusBadge variant="neutral">{t("status.DRAFT")}</StatusBadge>}
        actions={
          <Button asChild variant="secondary">
            <Link to="/invoices">{t("back")}</Link>
          </Button>
        }
      />

      {issuedBanner ? (
        <p className="mb-4 text-sm text-ink-muted" data-testid="invoice-issued-banner">
          {t("issuedSuccess", { number: issuedBanner })}
        </p>
      ) : null}

      {issueError ? (
        <p
          role="alert"
          className="mb-4 text-sm text-bad-ink"
          data-testid="invoice-issue-error"
        >
          {issueError}
        </p>
      ) : null}

      <InvoiceForm
        key={invoice.updatedAt}
        mode="edit"
        initial={invoice}
        saving={updateMutation.isPending}
        primaryLabel={t("saveDraft")}
        onSubmit={handleSave}
        secondaryAction={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIssueOpen(true)}
              disabled={issueMutation.isPending || invoice.lines.length === 0}
              data-testid="invoice-issue-open"
            >
              {t("issue")}
            </Button>
            {isOfficeStaff ? (
              <Button
                type="button"
                variant="secondary"
                className="text-bad-ink hover:bg-bad-bg hover:text-bad-ink"
                data-testid="invoice-cancel-open"
                onClick={() => {
                  setCancelReason("");
                  setCancelError(null);
                  setCancelOpen(true);
                }}
              >
                {t("cancel")}
              </Button>
            ) : null}
          </div>
        }
      />

      <ConfirmDialog
        open={issueOpen}
        onOpenChange={setIssueOpen}
        title={t("issueTitle")}
        description={t("issueDescription")}
        confirmLabel={t("issueConfirm")}
        onConfirm={() => void handleIssue()}
        loading={issueMutation.isPending}
      />

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={t("cancelTitle")}
        description={t("cancelDescription")}
        confirmLabel={t("cancelConfirm")}
        destructive
        loading={cancelMutation.isPending}
        onConfirm={() => void handleCancelInvoice()}
      >
        <div className="space-y-2">
          <Label htmlFor="invoice-cancel-reason">{t("cancelReasonLabel")}</Label>
          <Textarea
            id="invoice-cancel-reason"
            rows={3}
            value={cancelReason}
            aria-invalid={cancelError ? true : undefined}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (cancelError) setCancelError(null);
            }}
            data-testid="invoice-cancel-reason"
          />
          {cancelError ? (
            <p role="alert" className="text-xs text-bad-ink">
              {cancelError}
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
    </div>
  );
}
