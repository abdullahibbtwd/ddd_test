import { randomBytes } from "node:crypto";
import {
  compareMoney,
  createId,
  DocumentType,
  ErrorCode,
  fieldMayIssueVisitInvoice,
  InvoiceStatus,
  Role,
  type EposPaymentPoll,
  type EposPaymentStarted,
  type EposPaymentView,
} from "@ddcrm/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { EposPaymentStatus, type Prisma } from "../generated/prisma/client";
import { updateActorContext } from "../audit/actor-context";
import type { AuthRequestUser } from "../auth/auth.types";
import { AppException } from "../common/errors/app.exception";
import { AppConfigService } from "../config/config.service";
import { MailQueueService } from "../mail/mail-queue.service";
import { renderPaymentReceivedEmail } from "../mail/templates/payment-received";
import { PaymentsService } from "../payments/payments.service";
import { lockInvoiceForUpdate } from "../prisma/lock-invoice";
import { PrismaService } from "../prisma/prisma.service";
import { EposGateway } from "./epos-gateway";
import {
  classifyEposStatus,
  eposNotifySignatureValid,
  parseEposNotify,
  type EposNotify,
} from "./epos-notify";
import { EposTerminalsService } from "./epos-terminals.service";

const WEBHOOK_ACTOR_LABEL = "webhook:mypos-epos";
const ORDER_SUFFIX_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const REFERENCE_MAX = 50;

function newOrderSuffix(): string {
  return Array.from(randomBytes(8), (b) => ORDER_SUFFIX_ALPHABET[b % 32]).join("");
}

function money(value: { toString(): string } | number | string): string {
  return Number(value).toFixed(2);
}

type PaymentRow = Prisma.EposPaymentGetPayload<{
  include: { terminal: { select: { label: true } } };
}>;

const paymentInclude = { terminal: { select: { label: true } } } as const;

export type EposNotifyOutcome =
  | { kind: "recorded"; paymentId: string; invoiceId: string }
  | { kind: "duplicate" }
  | { kind: "updated"; status: EposPaymentStatus }
  | { kind: "ignored"; reason: string };

@Injectable()
export class EposPaymentsService {
  private readonly logger = new Logger(EposPaymentsService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(EposGateway) private readonly gateway: EposGateway,
    @Inject(EposTerminalsService) private readonly terminals: EposTerminalsService,
    @Inject(MailQueueService) private readonly mailQueue: MailQueueService,
  ) {}

  async start(user: AuthRequestUser, invoiceId: string, terminalId?: string): Promise<EposPaymentStarted> {
    this.gateway.assertConfigured();
    const invoice = await this.assertCanCharge(user, invoiceId);
    await this.resumePending(invoiceId);

    const pending = await this.findPending(invoiceId);
    if (pending) {
      if (terminalId && terminalId !== pending.terminalId) {
        throw new AppException(
          ErrorCode.EPOS_PAYMENT_IN_PROGRESS,
          "A card payment is already waiting on the terminal",
        );
      }
      return { ...this.toView(pending), invoiceNumber: invoice.number! };
    }

    const terminal = await this.terminals.resolveForPayment(user.id, terminalId);
    const created = await this.insertPending(invoice, user.id, terminal);
    if (created.existing) {
      return { ...this.toView(created.row), invoiceNumber: invoice.number! };
    }

    let remote;
    try {
      remote = await this.gateway.createPayment({
        reference: created.row.reference,
        amount: money(created.row.amount),
        currency: created.row.currency,
        tid: terminal.tid,
        description: `Фактура ${invoice.number}`,
      });
    } catch (error) {
      await this.prisma.eposPayment.update({
        where: { id: created.row.id },
        data: { status: EposPaymentStatus.FAILED, completedAt: new Date() },
      });
      throw error;
    }

    const saved = await this.prisma.eposPayment.update({
      where: { id: created.row.id },
      data: { eposPaymentId: remote.paymentId },
      include: paymentInclude,
    });
    const finished = await this.applyRemote(saved, remote.status, remote.rrn, remote.paymentId);
    return { ...this.toView(finished), invoiceNumber: invoice.number! };
  }

  async status(user: AuthRequestUser, invoiceId: string): Promise<EposPaymentPoll> {
    const invoice = await this.assertCanCharge(user, invoiceId);
    let latest = await this.prisma.eposPayment.findFirst({
      where: { invoiceId },
      orderBy: { createdAt: "desc" },
      include: paymentInclude,
    });
    if (
      latest &&
      latest.status === EposPaymentStatus.PENDING &&
      latest.eposPaymentId &&
      this.gateway.configured
    ) {
      latest = await this.refreshFromGateway(latest);
    }
    const outstanding = await this.payments.getInvoiceOutstanding(invoiceId);
    return {
      invoiceNumber: invoice.number!,
      outstanding,
      gatewayConfigured: this.gateway.configured,
      payment: latest ? this.toView(latest) : null,
    };
  }

  /**
   * MPRNotify. The signature is HMAC-SHA256 of the raw form body. A repeated
   * notification for the same payment does not create a second CARD row.
   */
  async handleNotify(rawBody: string, signature: string | undefined): Promise<EposNotifyOutcome> {
    if (!this.config.eposConfigured || !this.config.eposWebhookSecret) {
      throw new AppException(ErrorCode.MYPOS_NOT_CONFIGURED, "myPOS ePOS is not configured");
    }
    updateActorContext({
      source: "api",
      actorUserId: null,
      actorLabel: WEBHOOK_ACTOR_LABEL,
    });
    if (!eposNotifySignatureValid(this.config.eposWebhookSecret, rawBody, signature)) {
      this.logger.warn("Rejected ePOS MPRNotify: invalid signature");
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Invalid signature");
    }
    const parsed = parseEposNotify(rawBody);
    if (!parsed.ok) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, parsed.message);
    }
    return this.applyNotify(parsed.notify);
  }

  private async applyNotify(notify: EposNotify): Promise<EposNotifyOutcome> {
    const row = await this.findNotifyTarget(notify);
    if (!row) {
      this.logger.error(
        `ePOS notify for reference ${notify.referenceNumber || notify.paymentId}: no attempt`,
      );
      throw new AppException(ErrorCode.NOT_FOUND, "Unknown ePOS payment");
    }
    if (row.paymentId || row.status === EposPaymentStatus.SUCCESS) {
      return { kind: "duplicate" };
    }
    const kind = classifyEposStatus(notify.status);
    if (kind === "pending") {
      return { kind: "ignored", reason: notify.status };
    }
    if (kind === "success") {
      if (notify.currency && notify.currency !== row.currency) {
        throw new AppException(ErrorCode.VALIDATION_FAILED, "Currency does not match");
      }
      if (compareMoney(notify.amount, money(row.amount)) !== 0) {
        throw new AppException(ErrorCode.VALIDATION_FAILED, "Amount does not match");
      }
      const updated = await this.applyRemote(row, "Success", notify.rrn, notify.paymentId);
      if (updated.paymentId && row.paymentId == null) {
        return { kind: "recorded", paymentId: updated.paymentId, invoiceId: updated.invoiceId };
      }
      return { kind: "duplicate" };
    }
    const status = statusFromKind(kind);
    await this.markFinished(row.id, status, notify.rrn);
    return { kind: "updated", status };
  }

  /** Ask ePOS about a pending attempt. One that never received a payment id is dropped. */
  private async resumePending(invoiceId: string): Promise<void> {
    const pending = await this.findPending(invoiceId);
    if (!pending) return;
    if (!pending.eposPaymentId) {
      await this.prisma.eposPayment.update({
        where: { id: pending.id },
        data: { status: EposPaymentStatus.FAILED, completedAt: new Date() },
      });
      return;
    }
    await this.refreshFromGateway(pending);
  }

  private async refreshFromGateway(row: PaymentRow): Promise<PaymentRow> {
    if (!row.eposPaymentId) return row;
    try {
      const remote = await this.gateway.getPayment(row.eposPaymentId);
      return await this.applyRemote(row, remote.status, remote.rrn, remote.paymentId);
    } catch (error) {
      this.logger.error(
        `Could not refresh ePOS payment ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return row;
    }
  }

  private async applyRemote(
    row: PaymentRow,
    remoteStatus: string,
    rrn: string | null,
    eposPaymentId: string | null,
  ): Promise<PaymentRow> {
    const kind = classifyEposStatus(remoteStatus);
    if (kind === "pending") return row;
    if (kind === "success") {
      const outcome = await this.recordSuccess(row.id, { rrn, eposPaymentId });
      if (outcome.kind === "recorded") {
        await this.sendReceipt(row.invoiceId, money(row.amount), rrn ?? row.reference);
      }
    } else if (row.status === EposPaymentStatus.PENDING) {
      await this.markFinished(row.id, statusFromKind(kind), rrn);
    }
    return this.prisma.eposPayment.findUniqueOrThrow({
      where: { id: row.id },
      include: paymentInclude,
    });
  }

  private async recordSuccess(
    id: string,
    extra: { rrn: string | null; eposPaymentId: string | null },
  ): Promise<{ kind: "recorded"; paymentId: string; invoiceId: string } | { kind: "duplicate" }> {
    const outcome = await this.prisma.transaction(async (tx) => {
      const row = await tx.eposPayment.findUnique({ where: { id } });
      if (!row) {
        throw new AppException(ErrorCode.NOT_FOUND, "Unknown ePOS payment");
      }
      if (row.paymentId) {
        return { kind: "duplicate" as const };
      }
      const locked = await lockInvoiceForUpdate(tx, row.invoiceId);
      if (!locked) {
        throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
      }
      if (locked.status !== InvoiceStatus.ISSUED) {
        throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
      }
      const again = await tx.eposPayment.findUnique({ where: { id } });
      if (again?.paymentId) return { kind: "duplicate" as const };

      const rrn = extra.rrn ?? row.rrn;
      const payment = await this.payments.createGatewayCardPayment(tx, {
        invoiceId: row.invoiceId,
        amount: money(row.amount),
        notes: `myPOS Carbon ePOS (order ${row.reference}, tid ${row.tid}${rrn ? `, rrn ${rrn}` : ""})`,
        createdById: row.createdById,
      });
      await tx.eposPayment.update({
        where: { id },
        data: {
          status: EposPaymentStatus.SUCCESS,
          paymentId: payment.id,
          rrn,
          eposPaymentId: extra.eposPaymentId ?? row.eposPaymentId,
          completedAt: new Date(),
        },
      });
      return { kind: "recorded" as const, paymentId: payment.id, invoiceId: row.invoiceId };
    });
    return outcome;
  }

  private async markFinished(
    id: string,
    status: EposPaymentStatus,
    rrn: string | null,
  ): Promise<void> {
    await this.prisma.eposPayment.updateMany({
      where: { id, status: EposPaymentStatus.PENDING },
      data: { status, rrn, completedAt: new Date() },
    });
  }

  private async insertPending(
    invoice: { id: string; number: string | null; currency: string },
    createdById: string,
    terminal: { id: string; tid: string },
  ): Promise<{ existing: boolean; row: PaymentRow }> {
    const reference = `${invoice.number}-${newOrderSuffix()}`;
    if (reference.length > REFERENCE_MAX) {
      throw new AppException(ErrorCode.CONFLICT, "Invoice number is too long for myPOS");
    }
    try {
      return await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, invoice.id);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }
        if (locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
        }
        const full = await tx.invoice.findUniqueOrThrow({
          where: { id: invoice.id },
          select: { documentType: true, number: true, currency: true },
        });
        if (full.documentType !== DocumentType.INVOICE || !full.number) {
          throw new AppException(ErrorCode.CONFLICT, "Card payment is only available for invoices");
        }
        const existing = await tx.eposPayment.findFirst({
          where: { invoiceId: invoice.id, status: EposPaymentStatus.PENDING },
          include: paymentInclude,
        });
        if (existing) return { existing: true, row: existing };

        const outstanding = await this.payments.getInvoiceOutstanding(invoice.id, tx);
        if (compareMoney(outstanding, "0.00") <= 0) {
          throw new AppException(ErrorCode.INVOICE_ALREADY_PAID, "Invoice is already paid");
        }
        const row = await tx.eposPayment.create({
          data: {
            id: createId(),
            invoiceId: invoice.id,
            terminalId: terminal.id,
            tid: terminal.tid,
            amount: outstanding,
            currency: full.currency,
            reference,
            createdById,
          },
          include: paymentInclude,
        });
        return { existing: false, row };
      });
    } catch (error) {
      if (!isUnique(error)) throw error;
      const existing = await this.findPending(invoice.id);
      if (!existing) throw error;
      return { existing: true, row: existing };
    }
  }

  private async findPending(invoiceId: string): Promise<PaymentRow | null> {
    return this.prisma.eposPayment.findFirst({
      where: { invoiceId, status: EposPaymentStatus.PENDING },
      include: paymentInclude,
    });
  }

  private async findNotifyTarget(notify: EposNotify): Promise<PaymentRow | null> {
    if (notify.referenceNumber) {
      const byRef = await this.prisma.eposPayment.findUnique({
        where: { reference: notify.referenceNumber },
        include: paymentInclude,
      });
      if (byRef) return byRef;
    }
    if (notify.paymentId) {
      return this.prisma.eposPayment.findUnique({
        where: { eposPaymentId: notify.paymentId },
        include: paymentInclude,
      });
    }
    return null;
  }

  private async assertCanCharge(user: AuthRequestUser, invoiceId: string) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        number: true,
        status: true,
        documentType: true,
        currency: true,
        visits: {
          select: {
            visit: {
              select: {
                createdById: true,
                site: { select: { areaId: true } },
                employees: { select: { userId: true, roleOnVisit: true } },
              },
            },
          },
        },
      },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    if (user.role === Role.FIELD) {
      const owned = invoice.visits.some(
        (link) =>
          user.areaIds.includes(link.visit.site.areaId) &&
          fieldMayIssueVisitInvoice({
            actorId: user.id,
            createdById: link.visit.createdById,
            employees: link.visit.employees,
          }),
      );
      if (!owned) {
        throw new AppException(
          invoice.visits.length === 0
            ? ErrorCode.FIELD_INVOICE_FORBIDDEN
            : ErrorCode.VISIT_NOT_OWNED,
          "You cannot take a card payment for this invoice",
        );
      }
    }
    if (invoice.status !== InvoiceStatus.ISSUED || !invoice.number) {
      throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
    }
    if (invoice.documentType !== DocumentType.INVOICE) {
      throw new AppException(ErrorCode.CONFLICT, "Card payment is only available for invoices");
    }
    return invoice;
  }

  private toView(row: PaymentRow): EposPaymentView {
    return {
      id: row.id,
      status: row.status,
      amount: money(row.amount),
      terminalId: row.terminalId,
      tid: row.tid,
      label: row.terminal.label,
      eposPaymentId: row.eposPaymentId,
      paymentId: row.paymentId,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt?.toISOString() ?? null,
    };
  }

  /** Same receipt as an online payment. Best effort: never fails the webhook. */
  private async sendReceipt(
    invoiceId: string,
    amountPaid: string,
    reference: string,
  ): Promise<void> {
    try {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: { number: true, currency: true, clientEmail: true, clientLegalName: true },
      });
      const to = invoice?.clientEmail?.trim();
      if (!invoice || !to) return;
      const outstanding = await this.payments.getInvoiceOutstanding(invoiceId);
      const rendered = await renderPaymentReceivedEmail({
        invoiceNumber: invoice.number ?? invoiceId,
        clientName: invoice.clientLegalName,
        amountPaid,
        currency: invoice.currency,
        paidOn: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Sofia" }).format(new Date()),
        reference,
        outstanding,
      });
      const enqueue = this.mailQueue.enqueue(
        { to, subject: rendered.subject, html: rendered.html, text: rendered.text },
        { jobId: `payment-receipt-epos-${reference}` },
      );
      await Promise.race([enqueue, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    } catch (error) {
      this.logger.warn(
        `ePOS receipt for invoice ${invoiceId} not queued: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

function statusFromKind(kind: "declined" | "cancelled" | "failed"): EposPaymentStatus {
  if (kind === "declined") return EposPaymentStatus.DECLINED;
  if (kind === "cancelled") return EposPaymentStatus.CANCELLED;
  return EposPaymentStatus.FAILED;
}

function isUnique(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  return code === "P2002" || code === "23505";
}
