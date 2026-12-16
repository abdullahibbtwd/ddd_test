import { randomBytes } from "node:crypto";
import {
  compareMoney,
  createId,
  DocumentType,
  ErrorCode,
  InvoiceStatus,
  type PaymentLinkResult,
  type PaymentLinkStatus,
  type PublicPaySummary,
} from "@ddcrm/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { updateActorContext } from "../audit/actor-context";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import { AppConfigService } from "../config/config.service";
import { MailQueueService } from "../mail/mail-queue.service";
import { renderPaymentReceivedEmail } from "../mail/templates/payment-received";
import { PaymentsService } from "../payments/payments.service";
import { lockInvoiceForUpdate } from "../prisma/lock-invoice";
import { PrismaService } from "../prisma/prisma.service";
import { MyposGatewayProvider } from "./mypos-gateway";
import { PayTokenService } from "./pay-token.service";

const WEBHOOK_ACTOR_LABEL = "webhook:mypos";
/** myPOS caps OrderID at 80 characters. */
const ORDER_ID_MAX = 80;
const ORDER_SUFFIX_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** 8 unambiguous characters (~40 bits): unique enough per checkout attempt. */
function newOrderSuffix(): string {
  return Array.from(randomBytes(8), (b) => ORDER_SUFFIX_ALPHABET[b % 32]).join("");
}

function money(value: { toString(): string } | number | string): string {
  return Number(value).toFixed(2);
}

export type WebhookOutcome =
  | { kind: "recorded"; paymentId: string; invoiceId: string }
  | { kind: "duplicate" }
  | { kind: "ignored"; reason: string };

@Injectable()
export class MyposService {
  private readonly logger = new Logger(MyposService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(MyposGatewayProvider) private readonly gatewayProvider: MyposGatewayProvider,
    @Inject(PayTokenService) private readonly payTokens: PayTokenService,
    @Inject(MailQueueService) private readonly mailQueue: MailQueueService,
  ) {}

  /**
   * Staff action: generates a signed myPOS checkout form for the outstanding
   * balance and makes sure the invoice has its public pay page (`payUrl`).
   */
  async createPaymentLink(
    user: AuthRequestUser,
    invoiceId: string,
  ): Promise<PaymentLinkResult> {
    const checkout = await this.generateCheckout(invoiceId, user.id, (result) =>
      this.staffReturnUrl(result, invoiceId),
    );
    const token = await this.payTokens.ensure(invoiceId, user.id);
    return { ...checkout, payUrl: this.payTokens.payUrl(token) };
  }

  private staffReturnUrl(result: "ok" | "cancel", invoiceId: string): string {
    return `${this.config.appUrl.replace(/\/+$/, "")}/api/mypos/return/${result}/${invoiceId}`;
  }

  /** Where myPOS sends a customer who started from the public pay page. */
  private publicReturnUrl(result: "ok" | "cancel", token: string): string {
    return `${this.config.appUrl.replace(/\/+$/, "")}/api/pay/${token}/return/${result}`;
  }

  /**
   * Public pay page, step 1: what the customer sees. Unknown / malformed token
   * is a plain 404 (no hint whether an invoice exists).
   */
  async getPublicPaySummary(token: string): Promise<PublicPaySummary> {
    const resolved = await this.payTokens.resolve(token);
    if (!resolved) {
      throw new AppException(ErrorCode.NOT_FOUND, "Pay link not found");
    }
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: resolved.invoiceId },
      select: {
        number: true,
        status: true,
        documentType: true,
        currency: true,
        dueDate: true,
        clientLegalName: true,
        client: { select: { name: true } },
      },
    });
    if (!invoice || !invoice.number) {
      throw new AppException(ErrorCode.NOT_FOUND, "Pay link not found");
    }

    const outstanding = await this.payments.getInvoiceOutstanding(resolved.invoiceId);
    const payable =
      invoice.status === InvoiceStatus.ISSUED &&
      invoice.documentType === DocumentType.INVOICE;
    const state: PublicPaySummary["state"] = !payable
      ? "UNAVAILABLE"
      : compareMoney(outstanding, "0.00") <= 0
        ? "PAID"
        : "PAYABLE";

    return {
      invoiceNumber: invoice.number,
      clientName: invoice.clientLegalName ?? invoice.client.name,
      amount: state === "UNAVAILABLE" ? "0.00" : outstanding,
      currency: invoice.currency,
      dueDate: invoice.dueDate ? dateToIsoDate(invoice.dueDate) : null,
      state,
    };
  }

  /**
   * Public pay page, step 2: signs a fresh myPOS form for the *current*
   * outstanding balance. Payments are attributed to whoever created the token.
   */
  async createPublicCheckout(token: string): Promise<PaymentLinkResult> {
    const resolved = await this.payTokens.resolve(token);
    if (!resolved) {
      throw new AppException(ErrorCode.NOT_FOUND, "Pay link not found");
    }
    const checkout = await this.generateCheckout(
      resolved.invoiceId,
      resolved.createdById,
      (result) => this.publicReturnUrl(result, token),
    );
    return { ...checkout, payUrl: this.payTokens.payUrl(token) };
  }

  /**
   * Signs a myPOS checkout form for the invoice's outstanding balance and records
   * the unpaid `payment_links` row. The row lock keeps "outstanding" consistent
   * with concurrent payments.
   */
  private async generateCheckout(
    invoiceId: string,
    createdById: string,
    returnUrl: (result: "ok" | "cancel") => string,
  ): Promise<Omit<PaymentLinkResult, "payUrl">> {
    const gateway = this.gatewayProvider.get();

    return this.prisma.transaction(async (tx) => {
      const locked = await lockInvoiceForUpdate(tx, invoiceId);
      if (!locked) {
        throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
      }
      if (locked.status !== InvoiceStatus.ISSUED) {
        throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
      }

      const invoice = await tx.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        select: { number: true, currency: true, documentType: true },
      });
      if (invoice.documentType !== DocumentType.INVOICE || !invoice.number) {
        throw new AppException(
          ErrorCode.CONFLICT,
          "Payment links are only available for invoices",
        );
      }

      const outstanding = await this.payments.getInvoiceOutstanding(invoiceId, tx);
      if (compareMoney(outstanding, "0.00") <= 0) {
        throw new AppException(ErrorCode.INVOICE_ALREADY_PAID, "Invoice is already paid");
      }

      // myPOS rejects an OrderID it has seen before (E_INVALID_PARAMS: order_id,
      // duplicate value). The sandbox store is shared by every developer and a
      // customer can retry or pay in several parts, so every checkout attempt
      // gets its own OrderID: "<invoice number>-<random>". The webhook finds the
      // invoice through payment_links.order_id.
      const orderId = `${invoice.number}-${newOrderSuffix()}`;
      if (orderId.length > ORDER_ID_MAX) {
        throw new AppException(
          ErrorCode.CONFLICT,
          "Invoice number is too long for myPOS",
        );
      }

      const amountNumber = Number(outstanding);

      const fields = gateway.generatePurchaseFields(
        {
          items: [
            {
              article: `Invoice ${invoice.number}`,
              quantity: 1,
              price: amountNumber,
              amount: amountNumber,
            },
          ],
        },
        orderId,
        {
          currency: invoice.currency,
          urlOk: returnUrl("ok"),
          urlCancel: returnUrl("cancel"),
          urlNotify: this.config.myposNotifyUrl,
          note: `Invoice ${invoice.number}`,
        },
      );

      await tx.paymentLink.create({
        data: {
          id: createId(),
          invoiceId,
          orderId,
          amount: outstanding,
          currency: invoice.currency,
          createdById,
        },
      });

      return {
        fields,
        checkoutUrl: gateway.checkoutUrl,
        amount: outstanding,
        invoiceNumber: invoice.number,
      };
    });
  }

  /** Whether a link was generated for the invoice and whether the webhook paid it. */
  async getPaymentLinkStatus(invoiceId: string): Promise<PaymentLinkStatus> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { number: true },
    });
    if (!invoice) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    if (!invoice.number) {
      throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
    }

    const [outstanding, payToken, last] = await Promise.all([
      this.payments.getInvoiceOutstanding(invoiceId),
      this.payTokens.find(invoiceId),
      this.prisma.paymentLink.findFirst({
        where: { invoiceId },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    return {
      invoiceNumber: invoice.number,
      outstanding,
      linkGenerated: last !== null,
      gatewayConfigured: this.payTokens.gatewayConfigured,
      payUrl: payToken ? this.payTokens.payUrl(payToken) : null,
      lastLink: last
        ? {
            id: last.id,
            amount: money(last.amount),
            createdAt: last.createdAt.toISOString(),
            paid: last.paidAt !== null,
            paidAt: last.paidAt?.toISOString() ?? null,
            transactionRef: last.myposTrnref,
          }
        : null,
    };
  }

  /**
   * Handles a myPOS server-to-server notification (`URL_Notify`).
   *
   * Throws (→ non-200, myPOS cancels the transaction) when the signature is bad
   * or the payment cannot be recorded. Returns normally only when the caller must
   * answer `200 OK`.
   */
  async handleWebhook(rawBody: string): Promise<WebhookOutcome> {
    // No user behind this request: attribute audit rows to the webhook itself.
    updateActorContext({
      source: "api",
      actorUserId: null,
      actorLabel: WEBHOOK_ACTOR_LABEL,
    });

    const gateway = this.gatewayProvider.get();

    // Field order is part of the signature, and URLSearchParams preserves it.
    const form = new FormData();
    for (const [key, value] of new URLSearchParams(rawBody)) {
      form.append(key, value);
    }

    const result = gateway.validateWebhook(form);
    if (!result.isValid) {
      this.logger.warn("Rejected myPOS webhook: invalid signature");
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Invalid signature");
    }

    if (result.method !== "IPCPurchaseNotify") {
      // IPCPurchaseRollback is sent when *our* notify answer was not "OK"; we
      // never recorded that payment, so there is nothing to undo.
      this.logger.warn(
        `myPOS webhook ${result.method} for order ${result.orderId} ignored`,
      );
      return { kind: "ignored", reason: result.method };
    }

    const paymentStatus = result.rawFields["PaymentStatus"];
    if (paymentStatus !== undefined && paymentStatus !== "1") {
      this.logger.warn(
        `myPOS webhook for order ${result.orderId} has PaymentStatus=${paymentStatus}; ignored`,
      );
      return { kind: "ignored", reason: `PaymentStatus=${paymentStatus}` };
    }

    const transactionRef = result.transactionRef?.trim();
    if (!transactionRef) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Missing IPC_Trnref");
    }
    if (!(result.amount > 0)) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Invalid amount");
    }

    const outcome = await this.recordPayment({
      orderId: result.orderId,
      amount: money(result.amount),
      currency: result.currency,
      transactionRef,
    });
    if (outcome.kind === "recorded") {
      await this.sendReceipt(outcome.invoiceId, money(result.amount), transactionRef);
    }
    return outcome;
  }

  /**
   * "Payment received" e-mail to the client. Best effort: the webhook must answer
   * `200 OK` once the payment is recorded, so a mail / queue problem is only logged.
   * The job id makes a retried notification harmless.
   */
  private async sendReceipt(
    invoiceId: string,
    amountPaid: string,
    transactionRef: string,
  ): Promise<void> {
    try {
      const invoice = await this.prisma.invoice.findUnique({
        where: { id: invoiceId },
        select: {
          number: true,
          currency: true,
          clientEmail: true,
          clientLegalName: true,
        },
      });
      const to = invoice?.clientEmail?.trim();
      if (!invoice || !to) {
        this.logger.warn(
          `No client e-mail for invoice ${invoiceId}: payment receipt skipped`,
        );
        return;
      }
      const outstanding = await this.payments.getInvoiceOutstanding(invoiceId);
      const rendered = await renderPaymentReceivedEmail({
        invoiceNumber: invoice.number ?? invoiceId,
        clientName: invoice.clientLegalName,
        amountPaid,
        currency: invoice.currency,
        paidOn: new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Sofia" }).format(
          new Date(),
        ),
        reference: transactionRef,
        outstanding,
      });
      const enqueue = this.mailQueue.enqueue(
        { to, subject: rendered.subject, html: rendered.html, text: rendered.text },
        { jobId: `payment-receipt-${transactionRef}` },
      );
      // Never let a dead queue hold the webhook answer.
      await Promise.race([enqueue, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    } catch (error) {
      this.logger.warn(
        `Payment receipt for invoice ${invoiceId} not queued: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async recordPayment(input: {
    orderId: string;
    amount: string;
    currency: string;
    transactionRef: string;
  }): Promise<WebhookOutcome> {
    // Fast path: myPOS retried a notification we already processed.
    const already = await this.prisma.paymentLink.findUnique({
      where: { myposTrnref: input.transactionRef },
      select: { id: true },
    });
    if (already) return { kind: "duplicate" };

    const candidate = await this.prisma.paymentLink.findFirst({
      where: { orderId: input.orderId, paidAt: null },
      orderBy: { createdAt: "desc" },
      select: { invoiceId: true },
    });
    if (!candidate) {
      const anyLink = await this.prisma.paymentLink.findFirst({
        where: { orderId: input.orderId },
        select: { id: true },
      });
      this.logger.error(
        `myPOS webhook for order ${input.orderId} (${input.transactionRef}): ${
          anyLink ? "link already paid" : "no payment link"
        }`,
      );
      throw anyLink
        ? new AppException(ErrorCode.CONFLICT, "Payment link is already paid")
        : new AppException(ErrorCode.NOT_FOUND, "Unknown order");
    }

    try {
      return await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, candidate.invoiceId);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }

        // Re-check under the lock: a concurrent retry may have won the race.
        const dup = await tx.paymentLink.findUnique({
          where: { myposTrnref: input.transactionRef },
          select: { id: true },
        });
        if (dup) return { kind: "duplicate" } as const;

        const link = await tx.paymentLink.findFirst({
          where: { orderId: input.orderId, paidAt: null },
          orderBy: { createdAt: "desc" },
        });
        if (!link) {
          throw new AppException(ErrorCode.CONFLICT, "Payment link is already paid");
        }
        if (locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(ErrorCode.INVOICE_NOT_ISSUED, "Invoice is not issued");
        }
        if (input.currency && input.currency !== link.currency) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "Currency does not match the payment link",
          );
        }
        if (compareMoney(input.amount, money(link.amount)) !== 0) {
          // Signed by myPOS, so it is what the customer really paid. Record the
          // real amount (the outstanding check below still applies).
          this.logger.warn(
            `myPOS amount ${input.amount} differs from link amount ${money(link.amount)} (order ${input.orderId})`,
          );
        }

        const payment = await this.payments.createGatewayCardPayment(tx, {
          invoiceId: link.invoiceId,
          amount: input.amount,
          notes: `myPOS online payment (order ${input.orderId}, ref ${input.transactionRef})`,
          createdById: link.createdById,
        });

        await tx.paymentLink.update({
          where: { id: link.id },
          data: {
            paidAt: new Date(),
            paymentId: payment.id,
            myposTrnref: input.transactionRef,
          },
        });

        return {
          kind: "recorded",
          paymentId: payment.id,
          invoiceId: link.invoiceId,
        } as const;
      });
    } catch (error) {
      this.logger.error(
        `myPOS payment ${input.transactionRef} for order ${input.orderId} was NOT recorded: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      throw error;
    }
  }
}
