import {
  BatchDueSkipReason,
  CURRENCY,
  DocumentType,
  ErrorCode,
  InvoiceStatus,
  isProvisionalInvoiceNumber,
  ServiceType,
  SiteStatus,
  VisitStatus,
  addMoney,
  assertCreditNoteLinesWithinOriginal,
  batchLineFromSubscription,
  buildLineAmounts,
  creditNoteWouldExceed,
  createId,
  defineAbilityFor,
  firstDayOfMonth,
  formatInvoiceNumber,
  isDueMonth,
  jobId,
  lastDayOfMonth,
  sumLines,
  type BatchCreateBody,
  type BatchCreateResult,
  type BatchCreatedItem,
  type BatchDueSkippedItem,
  type BatchFailedItem,
  type BatchIssueBody,
  type BatchIssueResult,
  type CreditNoteCreateBody,
  type DebitNoteCreateBody,
  type EmailEnqueueResult,
  type EmailEventList,
  type EmailSendBody,
  type InvoiceItem,
  type InvoiceLineInput,
  type SubscriptionFrequencyType,
} from "@ddcrm/shared";
import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable } from "@nestjs/common";
import { QUEUE_NAMES } from "@ddcrm/shared";
import type { Queue } from "bullmq";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate, isoDateToDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import type { ServiceType as PrismaServiceType } from "../generated/prisma/client";
import {
  lockInvoiceCounterForUpdate,
  lockInvoiceForUpdate,
  readInvoiceCounterValue,
} from "../prisma/lock-invoice";
import { PrismaService } from "../prisma/prisma.service";
import { normalizeVatBasis } from "./invoice-line-vat-basis";
import { supplierSnapshotData } from "./supplier-snapshot";
import { assertValidVatRates } from "./invoice-vat-rate";
import { InvoicePdfService } from "./invoice-pdf.service";
import { InvoicesService } from "./invoices.service";

export const INVOICE_EMAIL_JOB = "send-invoice-email";

export type InvoiceEmailJobData = {
  invoiceId: string;
  emailEventId: string;
  to: string;
  attempt: number;
  /** Add the public pay-page button (decided again at send time). */
  includePaymentLink?: boolean;
  /** User who sent it; online payments via the e-mailed link are attributed to them. */
  sentById?: string;
};

const TREATMENT_LABELS: Record<PrismaServiceType, string> = {
  INSECT_CONTROL: "Дезинсекция",
  RODENT_CONTROL: "Дератизация",
  DISINFECTION: "Дезинфекция",
  OTHER: "Друго",
};

const DEFAULT_VAT_RATE = "20.00";

@Injectable()
export class InvoicesDocumentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(InvoicePdfService) private readonly invoicePdf: InvoicePdfService,
    @InjectQueue(QUEUE_NAMES.INVOICE_EMAIL)
    private readonly invoiceEmailQueue: Queue<InvoiceEmailJobData>,
  ) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  private assertCan(
    user: AuthRequestUser,
    action: "read" | "issue" | "cancelViaCreditNote" | "sendEmail" | "batchCreate",
  ) {
    const ability = this.abilityFor(user);
    if (!ability.can(action, "Invoice")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
    }
  }

  private lineCreateData(invoiceId: string, lines: InvoiceLineInput[]) {
    return lines.map((line, index) => {
      const amounts = buildLineAmounts(line);
      return {
        id: createId(),
        invoiceId,
        lineNo: index + 1,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        vatRate: line.vatRate,
        lineTotal: amounts.lineTotal,
        vatAmount: amounts.vatAmount,
        vatBasis: normalizeVatBasis(line),
      };
    });
  }

  /**
   * Credit/debit notes inherit the original's 0%-VAT legal basis when the
   * client omitted it; still rejects with VAT_BASIS_REQUIRED if none is known.
   */
  private withInheritedVatBasis(
    lines: InvoiceLineInput[],
    originalLines: Array<{ vatRate: { toString(): string }; vatBasis: string | null }>,
  ): InvoiceLineInput[] {
    const fallback =
      originalLines.find((l) => Number(l.vatRate) === 0 && l.vatBasis?.trim())?.vatBasis ?? null;
    const out = lines.map((line) =>
      Number(line.vatRate) === 0 && !line.vatBasis?.trim() && fallback
        ? { ...line, vatBasis: fallback }
        : line,
    );
    if (out.some((l) => Number(l.vatRate) === 0 && !l.vatBasis?.trim())) {
      throw new AppException(
        ErrorCode.VAT_BASIS_REQUIRED,
        "VAT basis is required for 0% VAT lines",
      );
    }
    return out;
  }

  private isSqlState(error: unknown, code: string): boolean {
    const walk = (value: unknown, depth = 0): boolean => {
      if (depth > 6 || value == null || typeof value !== "object") return false;
      const obj = value as Record<string, unknown>;
      if (obj.code === code) return true;
      if (typeof obj.message === "string" && obj.message.includes(code)) return true;
      for (const key of ["cause", "meta", "original", "driverAdapterError", "error"]) {
        if (key in obj && walk(obj[key], depth + 1)) return true;
      }
      return false;
    };
    return walk(error);
  }

  private moneyFromLines(lines: InvoiceLineInput[]) {
    const totals = sumLines(
      lines.map((line) => ({
        amount: buildLineAmounts(line).lineTotal,
        vatRate: line.vatRate,
      })),
    );
    return totals;
  }

  private async nextNumber(tx: Parameters<Parameters<PrismaService["transaction"]>[0]>[0]) {
    const counter = await lockInvoiceCounterForUpdate(tx);
    const used = Number(counter.next_value);
    const number = formatInvoiceNumber(used);
    await tx.invoiceCounter.update({
      where: { id: "default" },
      data: { nextValue: used + 1 },
    });
    const nextValue = Number(await readInvoiceCounterValue(tx));
    if (nextValue !== used + 1) {
      throw new AppException(
        ErrorCode.INVOICE_NUMBER_COUNTER_CORRUPTED,
        "Invoice number counter corrupted",
      );
    }
    return number;
  }

  private async loadIssuedOriginal(id: string) {
    const original = await this.prisma.invoice.findUnique({
      where: { id },
      include: { lines: { orderBy: { lineNo: "asc" } } },
    });
    if (!original) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    return original;
  }

  async createCreditNote(
    user: AuthRequestUser,
    invoiceId: string,
    body: CreditNoteCreateBody,
  ): Promise<InvoiceItem> {
    this.assertCan(user, "cancelViaCreditNote");
    if (body.referencesInvoiceId !== invoiceId) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        "referencesInvoiceId must match path id",
      );
    }

    assertValidVatRates(body.lines);

    const original = await this.loadIssuedOriginal(invoiceId);
    if (original.documentType !== DocumentType.INVOICE) {
      throw new AppException(
        ErrorCode.CREDIT_NOTE_FOR_NON_ISSUED,
        "Credit note requires an issued invoice",
      );
    }

    if (original.status !== InvoiceStatus.ISSUED) {
      throw new AppException(
        ErrorCode.CREDIT_NOTE_FOR_NON_ISSUED,
        "Credit note requires an issued invoice",
      );
    }

    // NOTE: body.isFullCancellation is a UI-only confirmation flag and is
    // ignored here. Whether the original becomes CANCELLED_BY_CREDIT_NOTE is
    // decided by the AFTER INSERT trigger: only when the credit's gross equals
    // the original's gross. Partial credits leave the original ISSUED.
    const creditLines = this.withInheritedVatBasis(body.lines, original.lines);
    const totals = this.moneyFromLines(creditLines);

    // Cap: Σ payments + Σ credits ≤ original gross (409 CREDIT_NOTE_EXCEEDS_ORIGINAL).
    // Reported before the per-line validation failure. Locked re-check runs below.
    const [priorCredits, priorPayments] = await Promise.all([
      this.prisma.invoice.aggregate({
        where: { referencesInvoiceId: invoiceId, documentType: DocumentType.CREDIT_NOTE },
        _sum: { grossAmount: true },
      }),
      this.prisma.payment.aggregate({
        where: { invoiceId },
        _sum: { amount: true },
      }),
    ]);
    if (
      creditNoteWouldExceed({
        originalGross: Number(original.grossAmount).toFixed(2),
        existingCreditNotes: Number(priorCredits._sum.grossAmount ?? 0).toFixed(2),
        newCreditGross: totals.gross,
        paymentsTotal: Number(priorPayments._sum.amount ?? 0).toFixed(2),
      })
    ) {
      throw new AppException(
        ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL,
        "Credit notes plus payments would exceed the original invoice",
      );
    }

    try {
      assertCreditNoteLinesWithinOriginal(
        creditLines,
        original.lines.map((l) => ({
          lineTotal: Number(l.lineTotal).toFixed(2),
          vatRate: Number(l.vatRate).toFixed(2),
        })),
      );
    } catch (error) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        error instanceof Error ? error.message : "Invalid credit note lines",
      );
    }

    const noteId = createId();

    try {
      await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, invoiceId);
        if (!locked || locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(
            ErrorCode.CREDIT_NOTE_FOR_NON_ISSUED,
            "Credit note requires an issued invoice",
          );
        }
        const [existingCredits, existingPayments] = await Promise.all([
          tx.invoice.aggregate({
            where: {
              referencesInvoiceId: invoiceId,
              documentType: DocumentType.CREDIT_NOTE,
            },
            _sum: { grossAmount: true },
          }),
          tx.payment.aggregate({
            where: { invoiceId },
            _sum: { amount: true },
          }),
        ]);
        if (
          creditNoteWouldExceed({
            originalGross: Number(original.grossAmount).toFixed(2),
            existingCreditNotes: Number(existingCredits._sum.grossAmount ?? 0).toFixed(2),
            newCreditGross: totals.gross,
            paymentsTotal: Number(existingPayments._sum.amount ?? 0).toFixed(2),
          })
        ) {
          throw new AppException(
            ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL,
            "Credit notes plus payments would exceed the original invoice",
          );
        }
        const number = await this.nextNumber(tx);
        const supplier = await supplierSnapshotData(tx);
        await tx.invoice.create({
          data: {
            id: noteId,
            number,
            status: InvoiceStatus.ISSUED,
            documentType: DocumentType.CREDIT_NOTE,
            clientId: original.clientId,
            issuedAt: new Date(),
            issuedById: user.id,
            clientLegalName: original.clientLegalName,
            clientEik: original.clientEik,
            clientVatNumber: original.clientVatNumber,
            clientRegisteredAddress: original.clientRegisteredAddress,
            clientLegalRepresentative: original.clientLegalRepresentative,
            clientEmail: original.clientEmail,
            clientPhone: original.clientPhone,
            ...supplier,
            currency: original.currency,
            netAmount: totals.net,
            vatAmount: totals.vat,
            grossAmount: totals.gross,
            dueDate: original.dueDate,
            referencesInvoiceId: invoiceId,
            creditNoteReason: body.reason,
            createdById: user.id,
          },
        });
        await tx.invoiceLine.createMany({
          data: this.lineCreateData(noteId, creditLines),
        });
        // AFTER INSERT trigger cancels the original ONLY on a full-amount credit.
      });
    } catch (error) {
      if (error instanceof AppException) throw error;
      // Concurrent / trigger guard: payments + credits exceed original gross.
      if (this.isSqlState(error, "23P07")) {
        throw new AppException(
          ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL,
          "Credit notes plus payments would exceed the original invoice",
        );
      }
      throw error;
    }

    return this.invoices.findOne(user, noteId);
  }

  async createDebitNote(
    user: AuthRequestUser,
    invoiceId: string,
    body: DebitNoteCreateBody,
  ): Promise<InvoiceItem> {
    this.assertCan(user, "issue");
    if (body.referencesInvoiceId !== invoiceId) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        "referencesInvoiceId must match path id",
      );
    }

    assertValidVatRates(body.lines);

    const original = await this.loadIssuedOriginal(invoiceId);
    if (original.status !== InvoiceStatus.ISSUED || original.documentType !== DocumentType.INVOICE) {
      throw new AppException(
        ErrorCode.DEBIT_NOTE_FOR_NON_ISSUED,
        "Debit note requires an issued invoice",
      );
    }

    const debitLines = this.withInheritedVatBasis(body.lines, original.lines);
    const totals = this.moneyFromLines(debitLines);
    const noteId = createId();

    await this.prisma.transaction(async (tx) => {
      const locked = await lockInvoiceForUpdate(tx, invoiceId);
      if (!locked || locked.status !== InvoiceStatus.ISSUED) {
        throw new AppException(
          ErrorCode.DEBIT_NOTE_FOR_NON_ISSUED,
          "Debit note requires an issued invoice",
        );
      }
      const number = await this.nextNumber(tx);
      const supplier = await supplierSnapshotData(tx);
      await tx.invoice.create({
        data: {
          id: noteId,
          number,
          status: InvoiceStatus.ISSUED,
          documentType: DocumentType.DEBIT_NOTE,
          clientId: original.clientId,
          issuedAt: new Date(),
          issuedById: user.id,
          clientLegalName: original.clientLegalName,
          clientEik: original.clientEik,
          clientVatNumber: original.clientVatNumber,
          clientRegisteredAddress: original.clientRegisteredAddress,
          clientLegalRepresentative: original.clientLegalRepresentative,
          clientEmail: original.clientEmail,
          clientPhone: original.clientPhone,
          ...supplier,
          currency: original.currency,
          netAmount: totals.net,
          vatAmount: totals.vat,
          grossAmount: totals.gross,
          dueDate: original.dueDate,
          referencesInvoiceId: invoiceId,
          creditNoteReason: null,
          notes: body.reason ?? null,
          createdById: user.id,
        },
      });
      await tx.invoiceLine.createMany({
        data: this.lineCreateData(noteId, debitLines),
      });
    });

    return this.invoices.findOne(user, noteId);
  }

  async enqueueEmail(
    user: AuthRequestUser,
    invoiceId: string,
    body: EmailSendBody = {},
  ): Promise<EmailEnqueueResult> {
    this.assertCan(user, "sendEmail");

    const invoice = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    if (
      (invoice.status !== InvoiceStatus.ISSUED &&
        invoice.status !== InvoiceStatus.CANCELLED_BY_CREDIT_NOTE) ||
      isProvisionalInvoiceNumber(invoice.number)
    ) {
      throw new AppException(
        ErrorCode.INVOICE_ALREADY_ISSUED,
        "Email requires an issued invoice",
        { status: invoice.status },
      );
    }

    const to = (body.to?.trim() || invoice.clientEmail || "").trim();
    if (!to) {
      throw new AppException(
        ErrorCode.CLIENT_EMAIL_MISSING,
        "Client email missing on invoice snapshot",
      );
    }

    const attempt = 1;
    const deterministicJobId = jobId("invoice_email", invoiceId, attempt);
    const emailEventId = createId();

    try {
      await this.prisma.emailEvent.create({
        data: {
          id: emailEventId,
          invoiceId,
          toAddress: to,
          jobId: deterministicJobId,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/email_events_job_id|unique|P2002/i.test(msg)) {
        const existing = await this.prisma.emailEvent.findUnique({
          where: { jobId: deterministicJobId },
        });
        if (existing) {
          return { jobId: deterministicJobId };
        }
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to record email event");
    }

    try {
      await this.invoiceEmailQueue.add(
        INVOICE_EMAIL_JOB,
        {
          invoiceId,
          emailEventId,
          to,
          attempt,
          includePaymentLink: body.includePaymentLink !== false,
          sentById: user.id,
        },
        { jobId: deterministicJobId },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // BullMQ rejects duplicate jobId — treat as idempotent success.
      if (/already exists|JobId|duplicat/i.test(msg)) {
        return { jobId: deterministicJobId };
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to enqueue email job");
    }

    return { jobId: deterministicJobId };
  }

  async listEmailEvents(user: AuthRequestUser, invoiceId: string): Promise<EmailEventList> {
    this.assertCan(user, "read");
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    const rows = await this.prisma.emailEvent.findMany({
      where: { invoiceId },
      orderBy: { createdAt: "desc" },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        invoiceId: row.invoiceId,
        notificationId: row.notificationId,
        visitId: row.visitId ?? null,
        kind: row.kind,
        toAddress: row.toAddress,
        sentAt: row.sentAt?.toISOString() ?? null,
        failedAt: row.failedAt?.toISOString() ?? null,
        error: row.error,
        jobId: row.jobId,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  async batchCreate(user: AuthRequestUser, body: BatchCreateBody): Promise<BatchCreateResult> {
    this.assertCan(user, "batchCreate");

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month)) {
      throw new AppException(ErrorCode.BATCH_MONTH_INVALID, "Invalid billing month");
    }

    const billingMonth = isoDateToDate(`${body.month}-01`);
    const monthStart = firstDayOfMonth(body.month);
    const monthEnd = lastDayOfMonth(body.month);

    // Active sites in scope (optional area). Subscriptions covering the month
    // are loaded; D3 due-month filtering happens in-app via isDueMonth.
    const sites = await this.prisma.site.findMany({
      where: {
        status: SiteStatus.ACTIVE,
        ...(body.areaId ? { areaId: body.areaId } : {}),
      },
      include: {
        subscriptions: {
          where: {
            startDate: { lte: billingMonth },
            OR: [{ endDate: null }, { endDate: { gte: billingMonth } }],
          },
          orderBy: { startDate: "desc" },
          take: 1,
        },
        client: { select: { id: true, name: true } },
      },
      orderBy: { name: "asc" },
    });

    const dueSkipped: BatchDueSkippedItem[] = [];
    const dueSites: typeof sites = [];

    for (const site of sites) {
      const sub = site.subscriptions[0];
      if (!sub) {
        // Sites without an active subscription covering this month are not
        // reported in dueSkipped unless they were in an earlier eligibility
        // set; batch only considers sites that would have been billed.
        continue;
      }
      if (site.excludeFromInvoicing) {
        dueSkipped.push({
          siteId: site.id,
          reason: BatchDueSkipReason.NOT_INVOICED,
          siteName: site.name,
          clientName: site.client.name,
          clientId: site.clientId,
        });
        continue;
      }
      const due = isDueMonth({
        startDate: dateToIsoDate(sub.startDate),
        frequency: sub.frequency as SubscriptionFrequencyType,
        asOfMonth: body.month,
        endDate: sub.endDate ? dateToIsoDate(sub.endDate) : null,
      });
      if (!due) {
        dueSkipped.push({
          siteId: site.id,
          reason: BatchDueSkipReason.NOT_DUE,
          siteName: site.name,
          clientName: site.client.name,
          clientId: site.clientId,
        });
        continue;
      }
      dueSites.push(site);
    }

    const existing = await this.prisma.invoice.findMany({
      where: {
        documentType: DocumentType.INVOICE,
        billingMonth,
        siteId: { in: dueSites.map((s) => s.id) },
      },
      select: { siteId: true },
    });
    const already = new Set(existing.map((e) => e.siteId).filter(Boolean));

    const toCreate = dueSites.filter((s) => !already.has(s.id));
    const alreadySkipped = dueSites.length - toCreate.length;
    const skipped = dueSkipped.length + alreadySkipped;

    if (body.dryRun) {
      return {
        created: toCreate.length,
        skipped,
        dueSkipped,
        siteIds: toCreate.map((s) => s.id),
        createdItems: toCreate.map((site) => ({
          siteId: site.id,
          siteName: site.name,
          clientId: site.clientId,
          clientName: site.client.name,
        })),
      };
    }

    const createdIds: string[] = [];
    const createdItems: BatchCreatedItem[] = [];
    const failedItems: BatchFailedItem[] = [];

    for (const site of toCreate) {
      const sub = site.subscriptions[0]!;
      const services = (sub.services as ServiceType[])
        .map((s) => TREATMENT_LABELS[s as PrismaServiceType] ?? s)
        .join(", ");
      const amounts = batchLineFromSubscription({
        rate: Number(sub.rate).toFixed(2),
        rateIncludesVat: sub.rateIncludesVat,
        vatRate: DEFAULT_VAT_RATE,
      });
      const line: InvoiceLineInput = {
        description: `Абонамент ${body.month} — ${site.name}${services ? ` (${services})` : ""}`,
        quantity: "1.000",
        unitPrice: amounts.unitPrice,
        vatRate: amounts.vatRate,
        vatBasis: null,
      };
      const gross = sub.rateIncludesVat
        ? Number(sub.rate).toFixed(2)
        : addMoney(amounts.lineTotal, amounts.vatAmount);
      const invoiceId = createId();

      try {
        await this.prisma.transaction(async (tx) => {
          await tx.invoice.create({
            data: {
              id: invoiceId,
              status: InvoiceStatus.DRAFT,
              documentType: DocumentType.INVOICE,
              clientId: site.clientId,
              currency: CURRENCY,
              netAmount: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
              grossAmount: gross,
              billingMonth,
              siteId: site.id,
              areaId: site.areaId,
              createdById: user.id,
              notes: `Пакетно фактуриране ${body.month}`,
            },
          });
          await tx.invoiceLine.create({
            data: {
              id: createId(),
              invoiceId,
              lineNo: 1,
              description: line.description,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              vatRate: line.vatRate,
              lineTotal: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
              vatBasis: null,
            },
          });

          // D4: link the month's visits for this site (not billable lines).
          // Skip visits already linked to any invoice (unique on visit_id),
          // especially those on an ISSUED invoice.
          const monthVisits = await tx.visit.findMany({
            where: {
              siteId: site.id,
              status: VisitStatus.ACTIVE,
              visitDate: {
                gte: isoDateToDate(monthStart),
                lte: isoDateToDate(monthEnd),
              },
              invoiceLinks: { none: {} },
            },
            select: { id: true },
          });
          if (monthVisits.length > 0) {
            await tx.invoiceVisit.createMany({
              data: monthVisits.map((v: { id: string }) => ({
                id: createId(),
                invoiceId,
                visitId: v.id,
              })),
              skipDuplicates: true,
            });
          }
        });
        createdIds.push(invoiceId);
        createdItems.push({
          invoiceId,
          siteId: site.id,
          siteName: site.name,
          clientId: site.clientId,
          clientName: site.client.name,
        });
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        if (/invoices_site_billing_month|unique|P2002/i.test(msg)) {
          continue;
        }
        failedItems.push({
          siteId: site.id,
          reason: msg,
          siteName: site.name,
          clientName: site.client.name,
        });
      }
    }

    return {
      created: createdIds.length,
      skipped: dueSkipped.length + (dueSites.length - createdIds.length),
      dueSkipped,
      siteIds: createdItems.map((c) => c.siteId),
      createdIds,
      createdItems,
      failedItems: failedItems.length > 0 ? failedItems : undefined,
    };
  }

  async batchIssue(user: AuthRequestUser, body: BatchIssueBody): Promise<BatchIssueResult> {
    this.assertCan(user, "issue");

    if (body.dryRun) {
      return {
        issued: body.invoiceIds,
        failed: [],
      };
    }

    const issued: string[] = [];
    const failed: Array<{ id: string; reason: string }> = [];

    for (const id of body.invoiceIds) {
      try {
        await this.invoices.issue(user, id);
        issued.push(id);
      } catch (error) {
        const reason =
          error instanceof AppException
            ? error.body.code
            : error instanceof Error
              ? error.message
              : "UNKNOWN";
        failed.push({ id, reason });
      }
    }

    return { issued, failed };
  }

  /** Used by PDF route — ability check only. */
  assertCanReadPdf(user: AuthRequestUser) {
    this.assertCan(user, "read");
  }

  renderPdf(invoiceId: string, copy: boolean) {
    return this.invoicePdf.renderById(invoiceId, copy);
  }
}
