import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Logger } from "@nestjs/common";
import { compareMoney, DocumentType, InvoiceStatus, QUEUE_NAMES } from "@ddcrm/shared";
import { dateToIsoDate } from "../common/date-string";
import { Job } from "bullmq";
import { runWithActorContextAsync } from "../audit/actor-context";
import {
  INVOICE_EMAIL_JOB,
  type InvoiceEmailJobData,
} from "../invoices/invoices-documents.service";
import { InvoicePdfService } from "../invoices/invoice-pdf.service";
import type { MailService } from "../mail/mail.types";
import { MAIL_SERVICE } from "../mail/mail.types";
import { PayTokenService } from "../mypos/pay-token.service";
import { renderInvoiceEmail } from "../mail/templates/invoice-email";
import { PaymentsService } from "../payments/payments.service";
import { PrismaService } from "../prisma/prisma.service";

@Processor(QUEUE_NAMES.INVOICE_EMAIL)
export class InvoiceEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(InvoiceEmailProcessor.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InvoicePdfService) private readonly invoicePdf: InvoicePdfService,
    @Inject(MAIL_SERVICE) private readonly mail: MailService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(PayTokenService) private readonly payTokens: PayTokenService,
  ) {
    super();
  }

  async process(job: Job<InvoiceEmailJobData>): Promise<{ ok: true }> {
    return runWithActorContextAsync(
      {
        source: "worker",
        actorUserId: null,
        actorLabel: `worker:${QUEUE_NAMES.INVOICE_EMAIL}:${job.name}`,
        requestId: job.id ? String(job.id) : null,
        ip: null,
      },
      async () => {
        if (job.name !== INVOICE_EMAIL_JOB) {
          this.logger.warn(`Unknown invoice-email job name: ${job.name}`);
          return { ok: true };
        }

        const { invoiceId, emailEventId, to } = job.data;
        this.logger.log(
          `Sending invoice email job ${job.id} invoice=${invoiceId} to=${to}`,
        );

        try {
          const pdf = await this.invoicePdf.renderById(invoiceId, false);
          const invoice = await this.prisma.invoice.findUniqueOrThrow({
            where: { id: invoiceId },
            select: {
              number: true,
              status: true,
              documentType: true,
              currency: true,
              dueDate: true,
              clientLegalName: true,
            },
          });

          // "Pay online" button: only for an issued invoice that still has a balance
          // and only when myPOS is configured. Never fails the e-mail.
          let payUrl: string | null = null;
          let amountDue: string | null = null;
          if (
            job.data.includePaymentLink &&
            job.data.sentById &&
            this.payTokens.gatewayConfigured &&
            invoice.status === InvoiceStatus.ISSUED &&
            invoice.documentType === DocumentType.INVOICE
          ) {
            try {
              const outstanding = await this.payments.getInvoiceOutstanding(invoiceId);
              if (compareMoney(outstanding, "0.00") > 0) {
                const token = await this.payTokens.ensure(invoiceId, job.data.sentById);
                payUrl = this.payTokens.payUrl(token);
                amountDue = outstanding;
              }
            } catch (error) {
              this.logger.warn(
                `Pay link skipped for invoice ${invoiceId}: ${error instanceof Error ? error.message : String(error)}`,
              );
            }
          }

          const rendered = await renderInvoiceEmail({
            invoiceNumber: invoice.number ?? invoiceId,
            clientName: invoice.clientLegalName,
            amountDue,
            currency: invoice.currency,
            dueDate: invoice.dueDate ? dateToIsoDate(invoice.dueDate) : null,
            payUrl,
          });

          await this.mail.send({
            to,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            attachments: [
              {
                filename: `faktura-${invoice.number ?? invoiceId}.pdf`,
                content: pdf,
                contentType: "application/pdf",
              },
            ],
          });

          const now = new Date();
          await this.prisma.emailEvent.update({
            where: { id: emailEventId },
            data: { sentAt: now, failedAt: null, error: null },
          });
          await this.prisma.invoice.update({
            where: { id: invoiceId },
            data: { emailSentAt: now, emailLastError: null },
          });

          return { ok: true };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(`Invoice email failed: ${message}`);

          await this.prisma.emailEvent.update({
            where: { id: emailEventId },
            data: { failedAt: new Date(), error: message },
          });

          const attempts = job.opts.attempts ?? 1;
          const isFinal = job.attemptsMade + 1 >= attempts;
          if (isFinal) {
            await this.prisma.invoice.update({
              where: { id: invoiceId },
              data: { emailLastError: message },
            });
          }

          throw error;
        }
      },
    );
  }
}
