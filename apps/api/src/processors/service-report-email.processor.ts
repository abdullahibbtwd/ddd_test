import { renderServiceReportEmail } from "../mail/templates/service-report";
import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Logger } from "@nestjs/common";
import { QUEUE_NAMES } from "@ddcrm/shared";
import { Job } from "bullmq";
import { runWithActorContextAsync } from "../audit/actor-context";
import type { MailService } from "../mail/mail.types";
import { MAIL_SERVICE } from "../mail/mail.types";
import { PrismaService } from "../prisma/prisma.service";
import {
  SERVICE_REPORT_EMAIL_JOB,
  type ServiceReportEmailJobData,
  ServiceReportService,
} from "../products/service-report.service";

@Processor(QUEUE_NAMES.SERVICE_REPORT_EMAIL)
export class ServiceReportEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(ServiceReportEmailProcessor.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ServiceReportService) private readonly reports: ServiceReportService,
    @Inject(MAIL_SERVICE) private readonly mail: MailService,
  ) {
    super();
  }

  async process(job: Job<ServiceReportEmailJobData>): Promise<{ ok: true }> {
    return runWithActorContextAsync(
      {
        source: "worker",
        actorUserId: null,
        actorLabel: `worker:${QUEUE_NAMES.SERVICE_REPORT_EMAIL}:${job.name}`,
        requestId: job.id ? String(job.id) : null,
        ip: null,
      },
      async () => {
        if (job.name !== SERVICE_REPORT_EMAIL_JOB) {
          this.logger.warn(`Unknown service-report-email job name: ${job.name}`);
          return { ok: true };
        }

        const { visitId, emailEventId, to } = job.data;
        this.logger.log(
          `Sending service-report email job ${job.id} visit=${visitId} to=${to}`,
        );

        try {
          const { buffer, filename } = await this.reports.renderByVisitId(visitId);

          const rendered = await renderServiceReportEmail({ filename });
          await this.mail.send({
            to,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
            attachments: [
              {
                filename,
                content: buffer,
                contentType: "application/pdf",
              },
            ],
          });

          await this.prisma.emailEvent.update({
            where: { id: emailEventId },
            data: { sentAt: new Date(), failedAt: null, error: null },
          });

          return { ok: true };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(`Service-report email failed: ${message}`);

          await this.prisma.emailEvent.update({
            where: { id: emailEventId },
            data: { failedAt: new Date(), error: message },
          });

          throw error;
        }
      },
    );
  }
}
