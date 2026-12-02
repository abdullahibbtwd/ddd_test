/**
 * Prints JSON for CLIENT_EMAIL layer checks (seed + post-sweep).
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/probe-e2e-client-email.ts
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { PrismaClient } from "../src/generated/prisma/client";

const NOTIFY_YES = "e2e-notify-yes@e2e.local";
const NOTIFY_NO = "e2e-notify-no@e2e.local";

async function main(): Promise<void> {
  loadEnvFiles();
  const env = parseEnv(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    const yes = await prisma.client.findFirst({ where: { email: NOTIFY_YES } });
    const no = await prisma.client.findFirst({ where: { email: NOTIFY_NO } });
    const agreement = await prisma.agreement.findFirst({
      where: { notes: "__e2e_notify_yes__" },
      orderBy: { createdAt: "asc" },
    });
    const notification = yes
      ? await prisma.notification.findFirst({
          where: {
            recipientType: "CLIENT_CONTACT",
            recipientClientId: yes.id,
            kind: "AGREEMENT_EXPIRING",
          },
          orderBy: { createdAt: "desc" },
        })
      : null;
    const emailEvent = notification
      ? await prisma.emailEvent.findFirst({
          where: {
            kind: "NOTIFICATION",
            notificationId: notification.id,
            toAddress: NOTIFY_YES,
          },
          orderBy: { createdAt: "desc" },
        })
      : null;

    console.log(
      JSON.stringify({
        yesNotify: yes?.notifyByEmail ?? null,
        yesId: yes?.id ?? null,
        noNotify: no?.notifyByEmail ?? null,
        agreementId: agreement?.id ?? null,
        agreementClientId: agreement?.clientId ?? null,
        notificationId: notification?.id ?? null,
        recipientClientId: notification?.recipientClientId ?? null,
        emailEventId: emailEvent?.id ?? null,
        sentAt: emailEvent?.sentAt ? emailEvent.sentAt.toISOString() : null,
      }),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
