/**
 * Resets QA test data without touching reference data.
 *
 *   pnpm qa:reset                       # from the repo root
 *   pnpm qa:reset --clear-audit         # also clear audit_log rows of the last 30 days
 *   pnpm --filter @ddcrm/api exec tsx scripts/reset-qa-environment.ts [--clear-audit]
 *
 * Behaviour (see docs/QA_RESET.md):
 *  - Refuses to run when NODE_ENV === "production".
 *  - Deletes rows whose identifier starts with `QA` or `E2E-` (clients / sites /
 *    products by `name`; invoices by client_legal_name or notes; visits by notes;
 *    cash_handovers by notes) plus everything hanging off them, in FK order.
 *  - NEVER deletes users, areas, site types or company_profile.
 *  - Clears QA/E2E issued documents and resets invoice_counters.next_value = 1
 *    (raised to max(number)+1 only if other, non-test numbered invoices remain).
 *  - Clears audit_log rows from the last 30 days ONLY with --clear-audit.
 *  - Prints a per-table summary.
 */
/* eslint-disable no-restricted-syntax -- QA reset tooling: raw SQL + a plain $transaction are required to suspend triggers and delete in FK order */
import { PrismaPg } from "@prisma/adapter-pg";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { PrismaClient } from "../src/generated/prisma/client";

/** Tables whose USER triggers (immutability / audit / guards) are suspended during the reset. */
const TRIGGER_TABLES = [
  "email_events",
  "notifications",
  "invoice_pay_tokens",
  "payment_links",
  "payments",
  "cash_handovers",
  "invoice_visit",
  "invoice_lines",
  "invoices",
  "visit_products",
  "monitoring_point_checks",
  "visit_employees",
  "visits",
  "monitoring_points",
  "food_sample_records",
  "food_sampling_schedules",
  "health_certificates",
  "client_employees",
  "agreements",
  "subscriptions",
  "sites",
  "clients",
  "products",
  "stored_files",
  "invoice_counters",
  "audit_log",
] as const;

/** Postgres regex: identifier begins with `QA` or `E2E-`. */
const PREFIX = "^(QA|E2E-)";

type Summary = Array<{ table: string; deleted: number }>;

function assertSafeEnvironment(): void {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run reset-qa-environment: NODE_ENV=production");
    process.exit(1);
  }
}

function describeTarget(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || "5432"}${u.pathname}`;
  } catch {
    return "(unparseable DATABASE_URL)";
  }
}

async function main(): Promise<void> {
  assertSafeEnvironment();
  loadEnvFiles();
  // .env files may set NODE_ENV — check again after loading.
  assertSafeEnvironment();

  const clearAudit = process.argv.includes("--clear-audit");
  const env = parseEnv();
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });

  console.log(`QA reset target: ${describeTarget(env.DATABASE_URL)}`);
  console.log(`Identifier prefix: 'QA*' or 'E2E-*'   clear-audit: ${clearAudit ? "yes" : "no"}`);

  const summary: Summary = [];
  let counterNote = "";

  try {
    await prisma.$transaction(
      async (tx) => {
        const del = async (table: string, run: Promise<number>): Promise<void> => {
          const deleted = await run;
          summary.push({ table, deleted });
        };

        // Suspend user triggers (immutability, audit, guards). Transactional DDL:
        // any failure rolls back, re-enabling everything.
        for (const table of TRIGGER_TABLES) {
          await tx.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
        }

        // ---- Resolve the QA/E2E id sets -------------------------------------
        await tx.$executeRaw`CREATE TEMP TABLE qa_clients ON COMMIT DROP AS
          SELECT id FROM clients WHERE name ~ ${PREFIX}`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_sites ON COMMIT DROP AS
          SELECT id FROM sites
          WHERE name ~ ${PREFIX} OR client_id IN (SELECT id FROM qa_clients)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_products ON COMMIT DROP AS
          SELECT id FROM products WHERE name ~ ${PREFIX}`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_visits ON COMMIT DROP AS
          SELECT id FROM visits
          WHERE site_id IN (SELECT id FROM qa_sites) OR COALESCE(notes, '') ~ ${PREFIX}`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_invoices ON COMMIT DROP AS
          SELECT id FROM invoices
          WHERE client_id IN (SELECT id FROM qa_clients)
             OR site_id IN (SELECT id FROM qa_sites)
             OR COALESCE(client_legal_name, '') ~ ${PREFIX}
             OR COALESCE(notes, '') ~ ${PREFIX}`;
        // Credit / debit notes of a QA invoice go too.
        await tx.$executeRaw`INSERT INTO qa_invoices
          SELECT id FROM invoices
          WHERE references_invoice_id IN (SELECT id FROM qa_invoices)
            AND id NOT IN (SELECT id FROM qa_invoices)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_agreements ON COMMIT DROP AS
          SELECT id FROM agreements
          WHERE client_id IN (SELECT id FROM qa_clients) OR site_id IN (SELECT id FROM qa_sites)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_employees ON COMMIT DROP AS
          SELECT id FROM client_employees
          WHERE client_id IN (SELECT id FROM qa_clients) OR site_id IN (SELECT id FROM qa_sites)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_certs ON COMMIT DROP AS
          SELECT id, document_file_id FROM health_certificates
          WHERE client_employee_id IN (SELECT id FROM qa_employees)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_schedules ON COMMIT DROP AS
          SELECT id FROM food_sampling_schedules WHERE site_id IN (SELECT id FROM qa_sites)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_food_records ON COMMIT DROP AS
          SELECT id, result_file_id FROM food_sample_records
          WHERE site_id IN (SELECT id FROM qa_sites)
             OR schedule_id IN (SELECT id FROM qa_schedules)`;
        await tx.$executeRaw`CREATE TEMP TABLE qa_notifications ON COMMIT DROP AS
          SELECT id FROM notifications
          WHERE recipient_client_id IN (SELECT id FROM qa_clients)
             OR entity_id IN (SELECT id FROM qa_clients)
             OR entity_id IN (SELECT id FROM qa_sites)
             OR entity_id IN (SELECT id FROM qa_invoices)
             OR entity_id IN (SELECT id FROM qa_agreements)
             OR entity_id IN (SELECT id FROM qa_certs)
             OR entity_id IN (SELECT id FROM qa_schedules)
             OR entity_id IN (SELECT id FROM qa_food_records)`;

        // ---- Delete in FK order (children first) ----------------------------
        await del(
          "email_events",
          tx.$executeRaw`DELETE FROM email_events
            WHERE invoice_id IN (SELECT id FROM qa_invoices)
               OR notification_id IN (SELECT id FROM qa_notifications)`,
        );
        await del(
          "notifications",
          tx.$executeRaw`DELETE FROM notifications WHERE id IN (SELECT id FROM qa_notifications)`,
        );
        await del(
          "invoice_pay_tokens",
          tx.$executeRaw`DELETE FROM invoice_pay_tokens WHERE invoice_id IN (SELECT id FROM qa_invoices)`,
        );
        await del(
          "payment_links",
          tx.$executeRaw`DELETE FROM payment_links WHERE invoice_id IN (SELECT id FROM qa_invoices)`,
        );
        await del(
          "payments",
          tx.$executeRaw`DELETE FROM payments WHERE invoice_id IN (SELECT id FROM qa_invoices)`,
        );
        await del(
          "cash_handovers",
          tx.$executeRaw`DELETE FROM cash_handovers WHERE COALESCE(notes, '') ~ ${PREFIX}`,
        );
        await del(
          "invoice_visit",
          tx.$executeRaw`DELETE FROM invoice_visit
            WHERE invoice_id IN (SELECT id FROM qa_invoices)
               OR visit_id IN (SELECT id FROM qa_visits)`,
        );
        await del(
          "invoice_lines",
          tx.$executeRaw`DELETE FROM invoice_lines WHERE invoice_id IN (SELECT id FROM qa_invoices)`,
        );
        // Notes first (FK RESTRICT on references_invoice_id), then the invoices.
        const notes = await tx.$executeRaw`DELETE FROM invoices
          WHERE id IN (SELECT id FROM qa_invoices) AND references_invoice_id IS NOT NULL`;
        const invoices = await tx.$executeRaw`DELETE FROM invoices
          WHERE id IN (SELECT id FROM qa_invoices)`;
        summary.push({ table: "invoices (credit/debit notes)", deleted: notes });
        summary.push({ table: "invoices (invoices / drafts)", deleted: invoices });
        await del(
          "visit_products",
          tx.$executeRaw`DELETE FROM visit_products
            WHERE visit_id IN (SELECT id FROM qa_visits)
               OR product_id IN (SELECT id FROM qa_products)`,
        );
        await del(
          "monitoring_point_checks",
          tx.$executeRaw`DELETE FROM monitoring_point_checks
            WHERE visit_id IN (SELECT id FROM qa_visits)
               OR point_id IN (SELECT id FROM monitoring_points WHERE site_id IN (SELECT id FROM qa_sites))`,
        );
        await del(
          "visit_employees",
          tx.$executeRaw`DELETE FROM visit_employees WHERE visit_id IN (SELECT id FROM qa_visits)`,
        );
        await del(
          "visits",
          tx.$executeRaw`DELETE FROM visits WHERE id IN (SELECT id FROM qa_visits)`,
        );
        await del(
          "monitoring_points",
          tx.$executeRaw`DELETE FROM monitoring_points WHERE site_id IN (SELECT id FROM qa_sites)`,
        );
        await del(
          "food_sample_records",
          tx.$executeRaw`DELETE FROM food_sample_records WHERE id IN (SELECT id FROM qa_food_records)`,
        );
        await del(
          "food_sampling_schedules",
          tx.$executeRaw`DELETE FROM food_sampling_schedules WHERE id IN (SELECT id FROM qa_schedules)`,
        );
        await del(
          "health_certificates",
          tx.$executeRaw`DELETE FROM health_certificates WHERE id IN (SELECT id FROM qa_certs)`,
        );
        await del(
          "client_employees",
          tx.$executeRaw`DELETE FROM client_employees WHERE id IN (SELECT id FROM qa_employees)`,
        );
        // Renewal chain: successors first (self FK RESTRICT).
        await del(
          "agreements",
          (async () => {
            const renewals = await tx.$executeRaw`DELETE FROM agreements
              WHERE id IN (SELECT id FROM qa_agreements) AND previous_agreement_id IS NOT NULL`;
            const rest = await tx.$executeRaw`DELETE FROM agreements
              WHERE id IN (SELECT id FROM qa_agreements)`;
            return renewals + rest;
          })(),
        );
        await del(
          "subscriptions",
          tx.$executeRaw`DELETE FROM subscriptions WHERE site_id IN (SELECT id FROM qa_sites)`,
        );
        await del(
          "sites",
          tx.$executeRaw`DELETE FROM sites WHERE id IN (SELECT id FROM qa_sites)`,
        );
        await del(
          "clients",
          tx.$executeRaw`DELETE FROM clients WHERE id IN (SELECT id FROM qa_clients)`,
        );
        await del(
          "products",
          tx.$executeRaw`DELETE FROM products WHERE id IN (SELECT id FROM qa_products)`,
        );
        // Files only referenced by the deleted certificates / food records (never the logo).
        await del(
          "stored_files",
          tx.$executeRaw`DELETE FROM stored_files f
            WHERE f.id IN (
              SELECT document_file_id FROM qa_certs WHERE document_file_id IS NOT NULL
              UNION
              SELECT result_file_id FROM qa_food_records WHERE result_file_id IS NOT NULL
            )
            AND NOT EXISTS (SELECT 1 FROM health_certificates h WHERE h.document_file_id = f.id)
            AND NOT EXISTS (SELECT 1 FROM food_sample_records r WHERE r.result_file_id = f.id)
            AND NOT EXISTS (SELECT 1 FROM company_profile c WHERE c.logo_file_id = f.id)`,
        );

        // ---- Invoice counter -------------------------------------------------
        const remaining = await tx.$queryRaw<{ max: bigint | null }[]>`
          SELECT MAX(number::bigint) AS max FROM invoices WHERE number IS NOT NULL`;
        const maxRemaining = remaining[0]?.max ?? null;
        const nextValue = maxRemaining === null ? 1n : maxRemaining + 1n;
        await tx.$executeRaw`INSERT INTO invoice_counters (id, next_value)
          VALUES ('default', ${nextValue})
          ON CONFLICT (id) DO UPDATE SET next_value = EXCLUDED.next_value`;
        counterNote =
          maxRemaining === null
            ? "invoice_counters.next_value reset to 1"
            : `invoice_counters.next_value set to ${nextValue} (non-test numbered invoices remain; max=${maxRemaining}, not reset to 1 to avoid duplicate numbers)`;

        // ---- Optional audit clear -------------------------------------------
        if (clearAudit) {
          await del(
            "audit_log (last 30 days)",
            tx.$executeRaw`DELETE FROM audit_log WHERE occurred_at >= NOW() - INTERVAL '30 days'`,
          );
        }

        for (const table of TRIGGER_TABLES) {
          await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
        }
      },
      { timeout: 120_000, maxWait: 30_000 },
    );

    console.log("\nQA reset summary");
    console.log("----------------");
    for (const row of summary) {
      console.log(`${row.table.padEnd(34)} ${String(row.deleted).padStart(6)}`);
    }
    console.log("----------------");
    console.log(counterNote);
    console.log(
      clearAudit
        ? "audit_log: last 30 days cleared (--clear-audit)"
        : "audit_log: untouched (pass --clear-audit to clear the last 30 days)",
    );
    console.log("users, areas, site_types, company_profile: untouched");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
