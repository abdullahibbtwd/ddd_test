/**
 * CLI for the notification sweep (Task 23 / D26).
 *
 *   pnpm notifications:sweep --asOf 2026-12-01 --dryRun
 *   pnpm notifications:sweep --asOf 2026-12-01
 *   pnpm notifications:sweep --asOf 2026-12-01 --noEmail
 *
 * --noEmail creates the in-app notifications but does not enqueue emails.
 * dryRun prints candidate entity counts without inserting notifications.
 * A live run invokes the same NotificationSweepService as the 07:00 Sofia cron
 * and the Settings → Notifications "Изпълни сега" button.
 */
import { todayInSofia } from "@ddcrm/shared";
import { NestFactory } from "@nestjs/core";
import type { Job } from "bullmq";
import { NotificationSweepService } from "../src/notifications/notification-sweep.service";
import { NotificationProcessor } from "../src/processors/notification.processor";
import { NOTIFICATION_SWEEP_JOB } from "../src/processors/notification-schedule";
import { WorkerModule } from "../src/worker.module";

function parseArgs(argv: string[]): { asOf: string; dryRun: boolean; noEmail: boolean } {
  let asOf = todayInSofia(new Date());
  let dryRun = false;
  let noEmail = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--noEmail" || arg === "--no-email") {
      noEmail = true;
      continue;
    }
    if (arg === "--dryRun" || arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--asOf" || arg === "--as-of") {
      const next = argv[i + 1];
      if (next && /^\d{4}-\d{2}-\d{2}$/.test(next)) {
        asOf = next;
        i += 1;
      }
      continue;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
      asOf = arg;
    }
  }
  return { asOf, dryRun, noEmail };
}

async function main(): Promise<void> {
  const { asOf, dryRun, noEmail } = parseArgs(process.argv.slice(2));
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: ["error", "warn", "log"],
  });
  try {
    if (dryRun) {
      const sweep = app.get(NotificationSweepService);
      const preview = await sweep.preview(asOf);
      console.log(JSON.stringify(preview, null, 2));
      return;
    }

    const processor = app.get(NotificationProcessor);
    const job = {
      name: NOTIFICATION_SWEEP_JOB,
      data: { asOf, noEmail },
    } as Job<{ asOf: string; noEmail: boolean }>;
    const result = await processor.runSweep(job);
    console.log(
      JSON.stringify(
        {
          asOf,
          dryRun: false,
          noEmail,
          created: result.created,
          emails: result.emails,
          byKind: result.byKind,
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
