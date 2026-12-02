/**
 * Prints JSON used by apps/web/e2e/task23-defects.spec.ts (D4: which visits a batch draft
 * is linked to). `invoice_visit` rows are not exposed by the HTTP API.
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/probe-e2e-task23.ts <invoiceId>
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { PrismaClient } from "../src/generated/prisma/client";

const E2E_T23_TAG = "__e2e_task23_v1__";

async function main(): Promise<void> {
  const invoiceId = process.argv[2];
  if (!invoiceId) throw new Error("usage: probe-e2e-task23.ts <invoiceId>");
  loadEnvFiles();
  const env = parseEnv(process.env);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });
  try {
    const links = await prisma.invoiceVisit.findMany({
      where: { invoiceId },
      include: { visit: { select: { visitDate: true, notes: true } } },
    });
    const lineCount = await prisma.invoiceLine.count({ where: { invoiceId } });
    // The visit that is already billed on the ISSUED fixture invoice must never move.
    const billed = await prisma.invoiceVisit.findMany({
      where: { visit: { notes: E2E_T23_TAG, visitDate: new Date("2026-08-25T00:00:00.000Z") } },
      include: { invoice: { select: { number: true, status: true } } },
    });
    console.log(
      JSON.stringify({
        linkedVisitDates: links
          .map((l) => l.visit.visitDate.toISOString().slice(0, 10))
          .sort(),
        lineCount,
        billedVisit: billed.map((b) => ({
          invoiceId: b.invoiceId,
          number: b.invoice.number,
          status: b.invoice.status,
        })),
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
