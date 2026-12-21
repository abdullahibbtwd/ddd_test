import {
  addMoney,
  agingBuckets,
  classifyInvoice,
  compareMoney,
  computeEmployeeCash,
  computeOutstandingV2,
  createId,
  defineAbilityFor,
  DocumentType,
  EmailEventKind,
  ErrorCode,
  InvoicePaymentClassification,
  InvoiceStatus,
  jobId,
  PaymentRecordMethod,
  Role,
  subtractMoney,
  todayInSofia,
  type CashLedgerQuery,
  type CashLedgerResponse,
  type EmailEnqueueResult,
  type EmailEventList,
  type HandoverCreateBody,
  type HandoverCreateResult,
  type HandoverItem,
  type HandoverReverseBody,
  type OutstandingPage,
  type OutstandingQuery,
  type PaymentCreateFieldBody,
  type PaymentCreateOfficeBody,
  type PaymentItem,
  type PaymentList,
  type ReminderSendBody,
} from "@ddcrm/shared";
import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable } from "@nestjs/common";
import { QUEUE_NAMES } from "@ddcrm/shared";
import type { Queue } from "bullmq";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate, isoDateToDate } from "../common/date-string";
import {
  ClientMutationKind,
  clientMutationKey,
  findClientMutation,
  raceWinner,
  recordClientMutation,
} from "../common/client-mutation";
import { AppException } from "../common/errors/app.exception";
import type { PaymentMethod as PrismaPaymentMethod } from "../generated/prisma/client";
import { lockInvoiceForUpdate } from "../prisma/lock-invoice";
import { noteTotalsByInvoice, ZERO_NOTE_TOTALS } from "../invoices/invoice-note-totals";
import { PrismaService } from "../prisma/prisma.service";

export const PAYMENT_REMINDER_JOB = "send-payment-reminder";

export type PaymentReminderJobData = {
  invoiceId: string;
  emailEventId: string;
  to: string;
  attempt: number;
};

function moneyString(value: { toString(): string } | number | string): string {
  return Number(value).toFixed(2);
}

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @InjectQueue(QUEUE_NAMES.PAYMENT_REMINDER)
    private readonly reminderQueue: Queue<PaymentReminderJobData>,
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
    action: "create" | "read" | "manage" | "sendReminder",
    subject:
      | "Payment"
      | "CashHandover"
      | "CashLedger"
      | "Outstanding"
      | "Invoice",
  ) {
    const ability = this.abilityFor(user);
    if (!ability.can(action as never, subject as never)) {
      throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
    }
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

  private mapWriteError(error: unknown, kind: "payment" | "handover"): never {
    if (this.isSqlState(error, "23P03")) {
      throw new AppException(
        ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING,
        "Payment exceeds outstanding balance",
      );
    }
    if (this.isSqlState(error, "23P02")) {
      throw new AppException(
        kind === "handover" ? ErrorCode.HANDOVER_IMMUTABLE : ErrorCode.PAYMENT_IMMUTABLE,
        kind === "handover" ? "Handover is immutable" : "Payment is immutable",
      );
    }
    if (error instanceof AppException) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    if (/payments_cash_collector|payments_method_allowed|CHECK/i.test(msg)) {
      throw new AppException(
        ErrorCode.PAYMENT_METHOD_MISMATCH,
        "Payment method / collector mismatch",
      );
    }
    throw error;
  }

  private toPaymentItem(row: {
    id: string;
    invoiceId: string | null;
    amount: { toString(): string };
    method: PrismaPaymentMethod;
    paidAt: Date;
    collectedByUserId: string | null;
    notes: string | null;
    createdById: string;
    createdAt: Date;
    collectedBy?: { name: string } | null;
  }): PaymentItem {
    if (row.invoiceId == null) {
      throw new AppException(ErrorCode.NOT_FOUND, "Payment is not linked to an invoice");
    }
    return {
      id: row.id,
      invoiceId: row.invoiceId,
      amount: moneyString(row.amount),
      method: row.method as PaymentItem["method"],
      paidAt: dateToIsoDate(row.paidAt),
      collectedByUserId: row.collectedByUserId,
      collectedByName: row.collectedBy?.name ?? null,
      notes: row.notes,
      createdById: row.createdById,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async paidSumForInvoice(
    invoiceId: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx?: { payment: { aggregate: (...args: any[]) => Promise<any> } },
  ): Promise<string> {
    const client = tx ?? this.prisma;
    const agg = await client.payment.aggregate({
      where: { invoiceId },
      _sum: { amount: true },
    });
    return moneyString(agg._sum.amount ?? 0);
  }

  /** gross − payments − credit notes + debit notes for one invoice. */
  private async outstandingForInvoice(
    invoiceId: string,
    gross: string,
    paid: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx?: { invoice: { groupBy: (...args: any[]) => Promise<any> } },
  ): Promise<string> {
    const totals = (await noteTotalsByInvoice(tx ?? this.prisma, [invoiceId])).get(invoiceId) ?? ZERO_NOTE_TOTALS;
    return computeOutstandingV2({
      gross,
      paymentsTotal: paid,
      creditNotesTotal: totals.credit,
      debitNotesTotal: totals.debit,
    });
  }

  /**
   * Outstanding balance (gross − payments − credits + debits) for one invoice.
   * Pass `tx` when the caller already holds the invoice row lock.
   */
  async getInvoiceOutstanding(
    invoiceId: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx?: any,
  ): Promise<string> {
    const client = tx ?? this.prisma;
    const invoice = await client.invoice.findUnique({
      where: { id: invoiceId },
      select: { grossAmount: true },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    const paid = await this.paidSumForInvoice(invoiceId, tx);
    return this.outstandingForInvoice(
      invoiceId,
      moneyString(invoice.grossAmount),
      paid,
      tx,
    );
  }

  /**
   * Records a CARD payment confirmed by an online gateway (myPOS webhook).
   * The caller must run inside `PrismaService.transaction()` with the invoice
   * row already locked (`lockInvoiceForUpdate`) and the invoice verified ISSUED.
   */
  async createGatewayCardPayment(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx: any,
    input: {
      invoiceId: string;
      amount: string;
      notes: string;
      createdById: string;
      paidAt?: Date;
    },
  ): Promise<PaymentItem> {
    try {
      const outstanding = await this.getInvoiceOutstanding(input.invoiceId, tx);
      if (compareMoney(input.amount, outstanding) > 0) {
        throw new AppException(
          ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING,
          "Payment exceeds outstanding balance",
        );
      }
      const row = await tx.payment.create({
        data: {
          id: createId(),
          invoiceId: input.invoiceId,
          amount: input.amount,
          method: PaymentRecordMethod.CARD,
          paidAt: isoDateToDate(todayInSofia(input.paidAt ?? new Date())),
          collectedByUserId: null,
          notes: input.notes,
          createdById: input.createdById,
        },
        include: { collectedBy: { select: { name: true } } },
      });
      return this.toPaymentItem(row);
    } catch (error) {
      this.mapWriteError(error, "payment");
    }
  }

  async createOfficePayment(
    user: AuthRequestUser,
    invoiceId: string,
    body: PaymentCreateOfficeBody,
  ): Promise<PaymentItem> {
    this.assertCan(user, "create", "Payment");
    if (user.role === Role.FIELD) {
      throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
    }

    if (body.method === PaymentRecordMethod.CASH) {
      if (!body.collectedByUserId) {
        throw new AppException(
          ErrorCode.PAYMENT_METHOD_MISMATCH,
          "collectedByUserId required for CASH",
        );
      }
    } else if (body.collectedByUserId) {
      throw new AppException(
        ErrorCode.PAYMENT_METHOD_MISMATCH,
        "collectedByUserId forbidden for non-CASH",
      );
    }

    try {
      const row = await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, invoiceId);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }
        if (locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(
            ErrorCode.INVOICE_NOT_ISSUED,
            "Invoice is not issued",
          );
        }

        const invoice = await tx.invoice.findUniqueOrThrow({
          where: { id: invoiceId },
          select: { grossAmount: true },
        });
        const paid = await this.paidSumForInvoice(invoiceId, tx);
        const outstanding = await this.outstandingForInvoice(
          invoiceId,
          moneyString(invoice.grossAmount),
          paid,
          tx,
        );
        if (compareMoney(body.amount, outstanding) > 0) {
          throw new AppException(
            ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING,
            "Payment exceeds outstanding balance",
          );
        }

        return tx.payment.create({
          data: {
            id: createId(),
            invoiceId,
            amount: body.amount,
            method: body.method,
            paidAt: isoDateToDate(body.paidAt),
            collectedByUserId:
              body.method === PaymentRecordMethod.CASH
                ? body.collectedByUserId!
                : null,
            notes: body.notes ?? null,
            createdById: user.id,
          },
          include: { collectedBy: { select: { name: true } } },
        });
      });
      return this.toPaymentItem(row);
    } catch (error) {
      this.mapWriteError(error, "payment");
    }
  }

  async createFieldPayment(
    user: AuthRequestUser,
    visitId: string,
    body: PaymentCreateFieldBody,
  ): Promise<{ item: PaymentItem; created: boolean }> {
    this.assertCan(user, "create", "Payment");

    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      select: {
        id: true,
        createdById: true,
        invoiceLinks: { select: { invoiceId: true }, take: 1 },
      },
    });
    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }

    if (user.role === Role.FIELD && visit.createdById !== user.id) {
      throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
    }

    const key = clientMutationKey(user.id, ClientMutationKind.VISIT_PAYMENT, visitId, body);
    const replayId = await findClientMutation(this.prisma, key);
    if (replayId) {
      return { item: await this.replayPayment(replayId), created: false };
    }

    const invoiceId = visit.invoiceLinks[0]?.invoiceId;
    if (!invoiceId) {
      throw new AppException(
        ErrorCode.VISIT_NOT_INVOICED,
        "Visit has no invoice yet",
      );
    }

    // OFFICE may supply collectedBy via... field body doesn't have it.
    // FIELD always = actor. OFFICE/ADMIN recording via visit route = actor as collector
    // unless we extend — task says: "or the supplied collectedByUserId for OFFICE".
    // Field body schema has no collectedByUserId; OFFICE using visit route uses actor.
    const collectorId = user.id;

    try {
      const row = await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, invoiceId);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }
        if (locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(
            ErrorCode.INVOICE_NOT_ISSUED,
            "Invoice is not issued",
          );
        }

        const invoice = await tx.invoice.findUniqueOrThrow({
          where: { id: invoiceId },
          select: { grossAmount: true },
        });
        const paid = await this.paidSumForInvoice(invoiceId, tx);
        const outstanding = await this.outstandingForInvoice(
          invoiceId,
          moneyString(invoice.grossAmount),
          paid,
          tx,
        );
        if (compareMoney(body.amount, outstanding) > 0) {
          throw new AppException(
            ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING,
            "Payment exceeds outstanding balance",
          );
        }

        const payment = await tx.payment.create({
          data: {
            id: createId(),
            invoiceId,
            amount: body.amount,
            method: PaymentRecordMethod.CASH,
            paidAt: isoDateToDate(body.paidAt),
            collectedByUserId: collectorId,
            notes: body.notes ?? null,
            createdById: user.id,
          },
          include: { collectedBy: { select: { name: true } } },
        });
        await recordClientMutation(tx, key, payment.id);
        return payment;
      });
      return { item: this.toPaymentItem(row), created: true };
    } catch (error) {
      const winnerId = await raceWinner(this.prisma, key);
      if (winnerId) return { item: await this.replayPayment(winnerId), created: false };
      this.mapWriteError(error, "payment");
    }
  }

  private async replayPayment(id: string): Promise<PaymentItem> {
    const row = await this.prisma.payment.findUnique({
      where: { id },
      include: { collectedBy: { select: { name: true } } },
    });
    if (!row) {
      throw new AppException(ErrorCode.NOT_FOUND, "Payment not found");
    }
    return this.toPaymentItem(row);
  }

  async listInvoicePayments(
    user: AuthRequestUser,
    invoiceId: string,
  ): Promise<PaymentList> {
    this.assertCan(user, "read", "Payment");

    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        grossAmount: true,
        visits: {
          select: {
            visit: { select: { createdById: true } },
          },
        },
      },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }

    if (user.role === Role.FIELD) {
      const ownsVisit = invoice.visits.some((v) => v.visit.createdById === user.id);
      if (!ownsVisit) {
        throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
      }
    }

    const where =
      user.role === Role.FIELD
        ? { invoiceId, createdById: user.id }
        : { invoiceId };

    const rows = await this.prisma.payment.findMany({
      where,
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      include: { collectedBy: { select: { name: true } } },
    });

    const paidSum = await this.paidSumForInvoice(invoiceId);
    const gross = moneyString(invoice.grossAmount);
    return {
      items: rows.map((r) => this.toPaymentItem(r)),
      outstanding: await this.outstandingForInvoice(invoiceId, gross, paidSum),
      grossAmount: gross,
      paidSum,
    };
  }

  async createHandover(
    user: AuthRequestUser,
    body: HandoverCreateBody,
  ): Promise<HandoverCreateResult> {
    this.assertCan(user, "create", "CashHandover");

    const cashBefore = await this.employeeCashTotals(body.employeeId);
    if (compareMoney(body.amount, cashBefore.outstanding) > 0) {
      throw new AppException(
        ErrorCode.CASH_HANDOVER_EXCEEDS_BALANCE,
        "Сумата за предаване надвишава наличната каса.",
        {
          collected: cashBefore.collected,
          handedOver: cashBefore.handedOver,
          outstanding: cashBefore.outstanding,
          amount: body.amount,
        },
      );
    }

    try {
      const handover = await this.prisma.cashHandover.create({
        data: {
          id: createId(),
          employeeId: body.employeeId,
          amount: body.amount,
          handedOverAt: isoDateToDate(body.handedOverAt),
          receivedByUserId: body.receivedByUserId,
          notes: body.notes ?? null,
          createdById: user.id,
        },
        include: {
          employee: { select: { name: true } },
          receivedBy: { select: { name: true } },
        },
      });

      const cash = await this.employeeCashTotals(body.employeeId);
      return {
        handover: {
          id: handover.id,
          employeeId: handover.employeeId,
          employeeName: handover.employee.name,
          amount: moneyString(handover.amount),
          handedOverAt: dateToIsoDate(handover.handedOverAt),
          receivedByUserId: handover.receivedByUserId,
          receivedByName: handover.receivedBy.name,
          notes: handover.notes,
          createdAt: handover.createdAt.toISOString(),
          createdById: handover.createdById,
        },
        ...cash,
      };
    } catch (error) {
      this.mapWriteError(error, "handover");
    }
  }

  /**
   * D27: reverse a handover. At most one reversal per handover (DB unique index +
   * pre-check). The original row stays untouched (immutable); the ledger shows
   * the reversal as a separate negative row so the net is the arithmetic sum.
   */
  async reverseHandover(
    user: AuthRequestUser,
    handoverId: string,
    body: HandoverReverseBody,
  ): Promise<HandoverCreateResult> {
    this.assertCan(user, "create", "CashHandover");

    const handover = await this.prisma.cashHandover.findUnique({
      where: { id: handoverId },
      include: {
        employee: { select: { name: true } },
        receivedBy: { select: { name: true } },
        reversal: { select: { id: true } },
      },
    });
    if (!handover) {
      throw new AppException(ErrorCode.NOT_FOUND, "Cash handover not found");
    }
    if (handover.reversal) {
      throw new AppException(
        ErrorCode.HANDOVER_ALREADY_REVERSED,
        "Handover is already reversed",
        { handoverId, reversalId: handover.reversal.id },
      );
    }
    if (compareMoney(body.amount, moneyString(handover.amount)) > 0) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        "Reversal amount cannot exceed the handover amount",
        { handoverAmount: moneyString(handover.amount), amount: body.amount },
      );
    }

    try {
      const reversal = await this.prisma.cashHandoverReversal.create({
        data: {
          id: createId(),
          handoverId,
          amount: body.amount,
          reason: body.reason,
          reversedAt: new Date(),
          reversedBy: user.id,
        },
      });
      const cash = await this.employeeCashTotals(handover.employeeId);
      return {
        handover: this.toReversalItem(reversal, handover),
        ...cash,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (
        this.isSqlState(error, "23505") ||
        this.isSqlState(error, "P2002") ||
        /cash_handover_reversals_handover_uidx/i.test(msg)
      ) {
        throw new AppException(
          ErrorCode.HANDOVER_ALREADY_REVERSED,
          "Handover is already reversed",
          { handoverId },
        );
      }
      this.mapWriteError(error, "handover");
    }
  }

  /** Ledger row for a reversal: negative amount, kind REVERSAL. */
  private toReversalItem(
    reversal: {
      id: string;
      handoverId: string;
      amount: { toString(): string };
      reason: string;
      reversedAt: Date;
      reversedBy: string;
      createdAt: Date;
    },
    handover: {
      employeeId: string;
      receivedByUserId: string;
      employee: { name: string };
      receivedBy: { name: string };
    },
  ): HandoverItem {
    return {
      id: reversal.id,
      employeeId: handover.employeeId,
      employeeName: handover.employee.name,
      amount: `-${moneyString(reversal.amount)}`,
      handedOverAt: todayInSofia(reversal.reversedAt),
      receivedByUserId: handover.receivedByUserId,
      receivedByName: handover.receivedBy.name,
      notes: null,
      createdAt: reversal.createdAt.toISOString(),
      createdById: reversal.reversedBy,
      kind: "REVERSAL",
      relatedHandoverId: reversal.handoverId,
      reason: reversal.reason,
    };
  }

  private async employeeCashTotals(employeeId: string): Promise<{
    collected: string;
    handedOver: string;
    outstanding: string;
  }> {
    const [payAgg, handAgg, revAgg] = await Promise.all([
      this.prisma.payment.aggregate({
        where: {
          method: PaymentRecordMethod.CASH,
          collectedByUserId: employeeId,
        },
        _sum: { amount: true },
      }),
      this.prisma.cashHandover.aggregate({
        where: { employeeId },
        _sum: { amount: true },
      }),
      this.prisma.cashHandoverReversal.aggregate({
        where: { handover: { employeeId } },
        _sum: { amount: true },
      }),
    ]);
    const collected = moneyString(payAgg._sum.amount ?? 0);
    // Reversals are negative contributions to the handed-over total.
    const handedOver = subtractMoney(
      moneyString(handAgg._sum.amount ?? 0),
      moneyString(revAgg._sum.amount ?? 0),
    );
    return computeEmployeeCash({
      payments: collected === "0.00" ? [] : [collected],
      handovers: handedOver === "0.00" ? [] : [handedOver],
    });
  }

  async outstandingReport(
    user: AuthRequestUser,
    query: OutstandingQuery,
  ): Promise<OutstandingPage> {
    this.assertCan(user, "read", "Outstanding");

    const asOf = query.asOf ?? todayInSofia(new Date());
    const page = query.page;
    const pageSize = query.pageSize;

    // D7: invoice rows use (gross − payments − credits); debit notes are
    // separate outstanding rows with their own due_date / classification.
    const invoices = await this.prisma.invoice.findMany({
      where: {
        status: {
          in: [InvoiceStatus.ISSUED, InvoiceStatus.CANCELLED_BY_CREDIT_NOTE],
        },
        documentType: "INVOICE",
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.areaId
          ? {
              OR: [
                { areaId: query.areaId },
                { site: { areaId: query.areaId } },
              ],
            }
          : {}),
        ...(query.from || query.to
          ? {
              dueDate: {
                ...(query.from ? { gte: isoDateToDate(query.from) } : {}),
                ...(query.to ? { lte: isoDateToDate(query.to) } : {}),
              },
            }
          : {}),
      },
      select: {
        id: true,
        number: true,
        clientId: true,
        dueDate: true,
        grossAmount: true,
        status: true,
        client: { select: { name: true } },
      },
      orderBy: [{ dueDate: "desc" }, { number: "desc" }],
    });

    const debitNotes = await this.prisma.invoice.findMany({
      where: {
        status: InvoiceStatus.ISSUED,
        documentType: DocumentType.DEBIT_NOTE,
        ...(query.clientId ? { clientId: query.clientId } : {}),
        ...(query.areaId
          ? {
              OR: [
                { areaId: query.areaId },
                { site: { areaId: query.areaId } },
              ],
            }
          : {}),
        ...(query.from || query.to
          ? {
              dueDate: {
                ...(query.from ? { gte: isoDateToDate(query.from) } : {}),
                ...(query.to ? { lte: isoDateToDate(query.to) } : {}),
              },
            }
          : {}),
      },
      select: {
        id: true,
        number: true,
        clientId: true,
        dueDate: true,
        grossAmount: true,
        status: true,
        referencesInvoiceId: true,
        client: { select: { name: true } },
      },
      orderBy: [{ dueDate: "desc" }, { number: "desc" }],
    });

    const paidGroups = await this.prisma.payment.groupBy({
      by: ["invoiceId"],
      where: { invoiceId: { in: invoices.map((i) => i.id) } },
      _sum: { amount: true },
    });
    const paidMap = new Map(
      paidGroups.map((g) => [g.invoiceId, moneyString(g._sum.amount ?? 0)]),
    );
    const noteTotals = await noteTotalsByInvoice(
      this.prisma,
      invoices.map((i) => i.id),
    );

    const invoiceRows = invoices.map((inv) => {
      const paidSum = paidMap.get(inv.id) ?? "0.00";
      const gross = moneyString(inv.grossAmount);
      const notes = noteTotals.get(inv.id) ?? ZERO_NOTE_TOTALS;
      // Invoice row excludes debit notes (they appear as separate rows).
      const outstanding = computeOutstandingV2({
        gross,
        paymentsTotal: paidSum,
        creditNotesTotal: notes.credit,
        debitNotesTotal: "0.00",
      });
      const dueDate = inv.dueDate ? dateToIsoDate(inv.dueDate) : asOf;
      const classification = classifyInvoice({
        status: inv.status,
        dueDate: inv.dueDate ? dueDate : null,
        outstanding,
        asOf,
      });
      const agingBucket =
        classification === InvoicePaymentClassification.OVERDUE
          ? agingBuckets(dueDate, asOf)
          : null;
      return {
        invoiceId: inv.id,
        number: inv.number ?? "",
        clientId: inv.clientId,
        clientName: inv.client.name,
        dueDate,
        grossAmount: gross,
        paidSum,
        outstanding,
        classification,
        agingBucket,
        documentType: "INVOICE" as const,
        referencesInvoiceId: null as string | null,
      };
    });

    const debitRows = debitNotes.map((dn) => {
      const gross = moneyString(dn.grossAmount);
      const dueDate = dn.dueDate ? dateToIsoDate(dn.dueDate) : asOf;
      const outstanding = gross;
      const classification = classifyInvoice({
        status: dn.status,
        dueDate: dn.dueDate ? dueDate : null,
        outstanding,
        asOf,
      });
      const agingBucket =
        classification === InvoicePaymentClassification.OVERDUE
          ? agingBuckets(dueDate, asOf)
          : null;
      return {
        invoiceId: dn.id,
        number: dn.number ?? "",
        clientId: dn.clientId,
        clientName: dn.client.name,
        dueDate,
        grossAmount: gross,
        paidSum: "0.00",
        outstanding,
        classification,
        agingBucket,
        documentType: "DEBIT_NOTE" as const,
        referencesInvoiceId: dn.referencesInvoiceId,
      };
    });

    const rows = [...invoiceRows, ...debitRows].filter(
      (r) => compareMoney(r.outstanding, "0.00") > 0,
    );

    const filtered = query.status
      ? rows.filter((r) => r.classification === query.status)
      : rows;

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    return { items, page, pageSize, total };
  }

  async cashLedger(
    user: AuthRequestUser,
    query: CashLedgerQuery,
  ): Promise<CashLedgerResponse> {
    this.assertCan(user, "read", "CashLedger");

    let employeeId = query.employeeId;
    if (user.role === Role.FIELD) {
      if (query.employeeId && query.employeeId !== user.id) {
        throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
      }
      employeeId = user.id;
    }

    const paymentWhere = {
      method: PaymentRecordMethod.CASH as PrismaPaymentMethod,
      collectedByUserId: employeeId ? employeeId : { not: null as string | null },
      ...(query.from || query.to
        ? {
            paidAt: {
              ...(query.from ? { gte: isoDateToDate(query.from) } : {}),
              ...(query.to ? { lte: isoDateToDate(query.to) } : {}),
            },
          }
        : {}),
    };

    const handoverWhere = {
      ...(employeeId ? { employeeId } : {}),
      ...(query.from || query.to
        ? {
            handedOverAt: {
              ...(query.from ? { gte: isoDateToDate(query.from) } : {}),
              ...(query.to ? { lte: isoDateToDate(query.to) } : {}),
            },
          }
        : {}),
    };

    // Reversals are dated by their Sofia calendar day (reversed_at is timestamptz),
    // so the from/to window is applied in memory below.
    const reversalWhere = employeeId ? { handover: { employeeId } } : {};

    const [payments, handovers, reversals] = await Promise.all([
      this.prisma.payment.findMany({
        where: paymentWhere,
        select: {
          amount: true,
          paidAt: true,
          collectedByUserId: true,
          collectedBy: { select: { id: true, name: true } },
        },
      }),
      this.prisma.cashHandover.findMany({
        where: handoverWhere,
        select: {
          amount: true,
          id: true,
          handedOverAt: true,
          employeeId: true,
          receivedByUserId: true,
          notes: true,
          createdAt: true,
          createdById: true,
          employee: { select: { id: true, name: true } },
          receivedBy: { select: { name: true } },
        },
        orderBy: [{ handedOverAt: "asc" }, { createdAt: "asc" }],
      }),
      this.prisma.cashHandoverReversal.findMany({
        where: reversalWhere,
        include: {
          handover: {
            include: {
              employee: { select: { id: true, name: true } },
              receivedBy: { select: { name: true } },
            },
          },
        },
        orderBy: { reversedAt: "asc" },
      }),
    ]);

    type Acc = {
      employeeId: string;
      employeeName: string;
      payments: string[];
      handovers: string[];
      dayMap: Map<
        string,
        { collected: string; handedOver: string; reversed: string; entries: HandoverItem[] }
      >;
    };
    const emptyDay = () => ({
      collected: "0.00",
      handedOver: "0.00",
      reversed: "0.00",
      entries: [] as HandoverItem[],
    });

    const byEmployee = new Map<string, Acc>();

    const ensure = (id: string, name: string): Acc => {
      let acc = byEmployee.get(id);
      if (!acc) {
        acc = {
          employeeId: id,
          employeeName: name,
          payments: [],
          handovers: [],
          dayMap: new Map(),
        };
        byEmployee.set(id, acc);
      }
      return acc;
    };

    for (const p of payments) {
      if (!p.collectedByUserId || !p.collectedBy) continue;
      const acc = ensure(p.collectedByUserId, p.collectedBy.name);
      const amt = moneyString(p.amount);
      acc.payments.push(amt);
      const day = dateToIsoDate(p.paidAt);
      const prev = acc.dayMap.get(day) ?? emptyDay();
      acc.dayMap.set(day, { ...prev, collected: addMoney(prev.collected, amt) });
    }

    for (const h of handovers) {
      const acc = ensure(h.employeeId, h.employee.name);
      const amt = moneyString(h.amount);
      acc.handovers.push(amt);
      const day = dateToIsoDate(h.handedOverAt);
      const prev = acc.dayMap.get(day) ?? emptyDay();
      acc.dayMap.set(day, {
        ...prev,
        handedOver: addMoney(prev.handedOver, amt),
        entries: [
          ...prev.entries,
          {
            id: h.id,
            employeeId: h.employeeId,
            employeeName: h.employee.name,
            amount: amt,
            handedOverAt: day,
            receivedByUserId: h.receivedByUserId,
            receivedByName: h.receivedBy.name,
            notes: h.notes,
            createdAt: h.createdAt.toISOString(),
            createdById: h.createdById,
            kind: "HANDOVER",
          },
        ],
      });
    }

    // D27: reversals are separate negative rows; handed-over total is the
    // arithmetic sum (original positive + reversal negative).
    for (const r of reversals) {
      const day = todayInSofia(r.reversedAt);
      if (query.from && day < query.from) continue;
      if (query.to && day > query.to) continue;
      const acc = ensure(r.handover.employeeId, r.handover.employee.name);
      const item = this.toReversalItem(r, r.handover);
      acc.handovers.push(item.amount);
      const prev = acc.dayMap.get(day) ?? emptyDay();
      acc.dayMap.set(day, {
        ...prev,
        handedOver: addMoney(prev.handedOver, item.amount),
        reversed: addMoney(prev.reversed, item.amount),
        entries: [...prev.entries, item],
      });
    }

    const employees = [...byEmployee.values()].map((acc) => {
      const totals = computeEmployeeCash({
        payments: acc.payments,
        handovers: acc.handovers,
      });
      const days = [...acc.dayMap.entries()]
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
        .map(([date, v]) => ({
          date,
          collected: v.collected,
          handedOver: v.handedOver,
          reversed: v.reversed,
          entries: v.entries,
        }));
      return {
        employeeId: acc.employeeId,
        employeeName: acc.employeeName,
        ...totals,
        days,
      };
    });

    employees.sort((a, b) => a.employeeName.localeCompare(b.employeeName, "bg"));

    return { employees };
  }

  async enqueueReminder(
    user: AuthRequestUser,
    invoiceId: string,
    body: ReminderSendBody = {},
  ): Promise<EmailEnqueueResult> {
    this.assertCan(user, "sendReminder", "Invoice");

    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true,
        status: true,
        dueDate: true,
        grossAmount: true,
        clientEmail: true,
        clientLegalName: true,
        number: true,
      },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    if (invoice.status !== InvoiceStatus.ISSUED) {
      throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
    }

    const paidSum = await this.paidSumForInvoice(invoiceId);
    const outstanding = await this.outstandingForInvoice(
      invoiceId,
      moneyString(invoice.grossAmount),
      paidSum,
    );
    const asOf = todayInSofia(new Date());
    const dueDate = invoice.dueDate ? dateToIsoDate(invoice.dueDate) : null;
    const classification = classifyInvoice({
      status: invoice.status,
      dueDate,
      outstanding,
      asOf,
    });

    if (
      classification !== InvoicePaymentClassification.OVERDUE &&
      body.force !== true
    ) {
      throw new AppException(
        ErrorCode.REMINDER_INVOICE_NOT_OVERDUE,
        "Invoice is not overdue",
        { classification },
      );
    }

    const to = (invoice.clientEmail ?? "").trim();
    if (!to) {
      throw new AppException(
        ErrorCode.REMINDER_NO_EMAIL,
        "Client email missing on invoice snapshot",
      );
    }

    const prior = await this.prisma.emailEvent.count({
      where: { invoiceId, kind: EmailEventKind.REMINDER },
    });
    const attempt = prior + 1;
    const deterministicJobId = jobId("invoice_reminder", invoiceId, attempt);
    const emailEventId = createId();

    try {
      await this.prisma.emailEvent.create({
        data: {
          id: emailEventId,
          invoiceId,
          kind: EmailEventKind.REMINDER,
          toAddress: to,
          jobId: deterministicJobId,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/email_events_job_id|unique|P2002/i.test(msg)) {
        return { jobId: deterministicJobId };
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to record reminder event");
    }

    try {
      await this.reminderQueue.add(
        PAYMENT_REMINDER_JOB,
        { invoiceId, emailEventId, to, attempt },
        { jobId: deterministicJobId },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/already exists|JobId|duplicat/i.test(msg)) {
        return { jobId: deterministicJobId };
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to enqueue reminder");
    }

    return { jobId: deterministicJobId };
  }

  async listReminderEvents(
    user: AuthRequestUser,
    invoiceId: string,
  ): Promise<EmailEventList> {
    this.assertCan(user, "read", "Invoice");
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { id: true },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    const rows = await this.prisma.emailEvent.findMany({
      where: { invoiceId, kind: EmailEventKind.REMINDER },
      orderBy: { createdAt: "desc" },
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        invoiceId: row.invoiceId,
        notificationId: row.notificationId,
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
}
