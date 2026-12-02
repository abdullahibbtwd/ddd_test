/**
 * Runs the notification sweep once against the current database.
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/run-notification-sweep.ts [YYYY-MM-DD]
 *
 * Boots the same worker entry as Tasks 16–19, enqueues emails, and delivers the
 * e2e CLIENT_CONTACT probe email directly so a large staff backlog cannot starve it.
 */
import { EmailEventKind, QUEUE_NAMES, todayInSofia } from "@ddcrm/shared";
import { getQueueToken } from "@nestjs/bullmq";
import { NestFactory } from "@nestjs/core";
import type { Job, Queue } from "bullmq";
import { MAIL_SERVICE, type MailService } from "../src/mail/mail.types";
import { deliverNotificationEmail } from "../src/notifications/deliver-notification-email";
import { NotificationProcessor } from "../src/processors/notification.processor";
import { NOTIFICATION_SWEEP_JOB } from "../src/processors/notification-schedule";
import { PrismaService } from "../src/prisma/prisma.service";
import { WorkerModule } from "../src/worker.module";

const E2E_NOTIFY_YES = "e2e-notify-yes@e2e.local";

async function main(): Promise<void> {
  const asOf = process.argv[2] && /^\d{4}-\d{2}-\d{2}$/.test(process.argv[2])
    ? process.argv[2]
    : todayInSofia(new Date());
  // Keep stdout small for Playwright execFile maxBuffer; staff enqueue is noisy.
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: ["error"],
  });
  try {
    const processor = app.get(NotificationProcessor);
    const prisma = app.get(PrismaService);
    const mail = app.get<MailService>(MAIL_SERVICE);
    const queue = app.get<Queue>(getQueueToken(QUEUE_NAMES.NOTIFICATIONS));
    // Pause + clear so Bull workers do not race the SMTP pool while this script
    // delivers the e2e CLIENT_CONTACT probe directly.
    await queue.pause().catch(() => undefined);
    await queue.obliterate({ force: true }).catch(() => undefined);
    const startedAt = new Date();
    const job = { name: NOTIFICATION_SWEEP_JOB, data: { asOf } } as Job<{ asOf: string }>;
    const result = await processor.runSweep(job);

    // Deliver the CLIENT_CONTACT probe immediately — do not wait behind hundreds of
    // staff INVOICE_OVERDUE jobs (and avoid SMTP pool close races on app.shutdown).
    const pending = await prisma.emailEvent.findFirst({
      where: {
        kind: EmailEventKind.NOTIFICATION,
        toAddress: E2E_NOTIFY_YES,
        sentAt: null,
        createdAt: { gte: startedAt },
      },
      orderBy: { createdAt: "desc" },
    });
    if (pending?.notificationId) {
      try {
        await deliverNotificationEmail({
          prisma,
          mail,
          data: {
            notificationId: pending.notificationId,
            emailEventId: pending.id,
            to: E2E_NOTIFY_YES,
          },
          actorLabel: "script:run-notification-sweep",
        });
      } catch {
        // deliverNotificationEmail already records failedAt; fall through to sent check.
      }
    }

    const row = await prisma.emailEvent.findFirst({
      where: {
        kind: EmailEventKind.NOTIFICATION,
        toAddress: E2E_NOTIFY_YES,
        sentAt: { not: null, gte: startedAt },
      },
      orderBy: { sentAt: "desc" },
    });
    const sent = Boolean(row);
    console.log(JSON.stringify({ asOf, created: result.created, clientEmailSent: sent }));
    if (!sent) process.exitCode = 1;
    // Drop the staff backlog we just enqueued so app.close() does not race
    // open SMTP sends ("Connection pool was closed").
    await queue.obliterate({ force: true }).catch(() => undefined);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
