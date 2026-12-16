/**
 * Task 26 close-out:
 *  1. Wipe seeded clients/sites/invoices (+ dependents). Keep users, areas,
 *     site_types, company_profile.
 *  2. Fresh dry-run + commit of RamboBook_firmi_kontakti.xlsx.
 *  3. Write MANUAL_REQUIRED review CSV (Bulgarian headers) to docs/evidence.
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/task26-commit-real-import.ts
 */
/* eslint-disable no-restricted-syntax -- one-shot migration tooling needs raw SQL + trigger suspend */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ImportBatchStatus, ImportResolution } from "@ddcrm/shared";
import { runWithActorContextAsync } from "../src/audit/actor-context";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { ImportService } from "../src/import/import.service";
import { createAppPrisma, type AppPrismaClient } from "../src/prisma/create-prisma";
import type { PrismaService } from "../src/prisma/prisma.service";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const WORKBOOK = resolve(ROOT, "RamboBook_firmi_kontakti.xlsx");
const EVIDENCE_DIR = resolve(ROOT, "docs/evidence/task-26");
const REVIEW_CSV = resolve(EVIDENCE_DIR, "review-required.csv");

const TRIGGER_TABLES = [
  "email_events",
  "notifications",
  "payments",
  "cash_handover_reversals",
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
  "import_review_rows",
  "import_batches",
  "invoice_counters",
  "audit_log",
] as const;

const ISSUE_BG: Record<string, string> = {
  MULTIPLE_AREAS: "Няколко района",
  MISSING_EIK: "Липсва ЕИК",
  INVALID_EIK: "Невалиден ЕИК",
  PHONE_EXTRACTED_FROM_NOTES: "Телефон извлечен от бележка",
  UNMAPPED_SECTOR: "Непознат сектор",
  MISSING_AREA: "Липсва район",
  MISSING_ADDRESS: "Липсва адрес",
  CLIENT_NOT_FOUND: "Клиентът не е намерен",
  DUPLICATE_EIK_IN_FILE: "Дублиран ЕИК във файла",
  EXISTING_CLIENT: "Клиентът вече съществува",
  EXISTING_SITE: "Обектът вече съществува",
};

const ENTITY_BG: Record<string, string> = {
  CLIENT: "Клиент",
  SITE: "Обект",
};

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function cell(raw: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const v = raw[key];
    if (v == null) continue;
    const s = String(v).trim();
    if (s) return s;
  }
  return "";
}

async function wipeDomainData(prisma: AppPrismaClient): Promise<void> {
  console.log("Wiping clients / sites / invoices / dependents (keeping users)…");
  await prisma.$transaction(
    async (tx) => {
      for (const table of TRIGGER_TABLES) {
        const exists = await tx.$queryRawUnsafe<{ exists: boolean }[]>(
          `SELECT to_regclass('public.${table}') IS NOT NULL AS exists`,
        );
        if (!exists[0]?.exists) continue;
        await tx.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER USER`);
      }

      const del = async (sql: string) => {
        try {
          await tx.$executeRawUnsafe(sql);
        } catch (error) {
          // Table may not exist in older DBs — ignore missing relation.
          const msg = error instanceof Error ? error.message : String(error);
          if (!/does not exist|undefined_table/i.test(msg)) throw error;
        }
      };

      await del(`DELETE FROM email_events`);
      await del(`DELETE FROM notifications`);
      await del(`DELETE FROM invoice_pay_tokens`);
      await del(`DELETE FROM payment_links`);
      await del(`DELETE FROM payments`);
      await del(`DELETE FROM cash_handover_reversals`);
      await del(`DELETE FROM cash_handovers`);
      await del(`DELETE FROM invoice_visit`);
      await del(`DELETE FROM invoice_lines`);
      // Notes first (self-FK), then invoices.
      await del(`DELETE FROM invoices WHERE references_invoice_id IS NOT NULL`);
      await del(`DELETE FROM invoices`);
      await del(`DELETE FROM visit_products`);
      await del(`DELETE FROM monitoring_point_checks`);
      await del(`DELETE FROM visit_employees`);
      await del(`DELETE FROM visits`);
      await del(`DELETE FROM monitoring_points`);
      await del(`DELETE FROM food_sample_records`);
      await del(`DELETE FROM food_sampling_schedules`);
      await del(`DELETE FROM health_certificates`);
      await del(`DELETE FROM client_employees`);
      await del(`DELETE FROM agreements WHERE previous_agreement_id IS NOT NULL`);
      await del(`DELETE FROM agreements`);
      await del(`DELETE FROM subscriptions`);
      await del(`DELETE FROM sites`);
      await del(`DELETE FROM clients`);
      await del(`DELETE FROM products`);
      await del(`DELETE FROM import_review_rows`);
      await del(`DELETE FROM import_batches`);
      await del(`
        DELETE FROM stored_files f
        WHERE NOT EXISTS (SELECT 1 FROM company_profile c WHERE c.logo_file_id = f.id)
      `);
      await del(`
        INSERT INTO invoice_counters (id, next_value) VALUES ('default', 1)
        ON CONFLICT (id) DO UPDATE SET next_value = 1
      `);
      await del(`DELETE FROM audit_log`);

      for (const table of TRIGGER_TABLES) {
        const exists = await tx.$queryRawUnsafe<{ exists: boolean }[]>(
          `SELECT to_regclass('public.${table}') IS NOT NULL AS exists`,
        );
        if (!exists[0]?.exists) continue;
        await tx.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER USER`);
      }
    },
    { timeout: 180_000, maxWait: 30_000 },
  );

  const users = await prisma.user.count();
  const clients = await prisma.client.count();
  const sites = await prisma.site.count();
  const invoices = await prisma.invoice.count();
  console.log(
    JSON.stringify(
      { afterWipe: { users, clients, sites, invoices } },
      null,
      2,
    ),
  );
  if (clients !== 0 || sites !== 0 || invoices !== 0) {
    throw new Error("Wipe incomplete — clients/sites/invoices still present");
  }
  if (users < 1) {
    throw new Error("No users left after wipe — aborting");
  }
}

async function writeManualReviewCsv(
  prisma: AppPrismaClient,
  batchId: string,
): Promise<{ path: string; rows: number }> {
  const rows = await prisma.importReviewRow.findMany({
    where: { batchId, resolution: ImportResolution.MANUAL_REQUIRED },
    orderBy: [{ rowNumber: "asc" }, { entityType: "asc" }],
  });

  const header = [
    "Ред",
    "Тип",
    "Проблем",
    "Код на проблема",
    "Име",
    "ЕИК",
    "Адрес на обекта",
    "Адрес на фирмата",
    "Район",
    "Сектор",
    "Телефон",
    "Имейл",
    "Контакт",
    "Бележка",
    "Какво да направите",
  ].join(",");

  const actionFor = (issue: string, entityType: string): string => {
    switch (issue) {
      case "MISSING_EIK":
        return "Намерете валиден ЕИК в ТР / сметката, създайте клиента ръчно в CRM, после прикачете обектите.";
      case "CLIENT_NOT_FOUND":
        return entityType === "SITE"
          ? "Клиентът липсва (няма ЕИК или е пропуснат). Създайте клиента ръчно, после обекта с този адрес."
          : "Създайте клиента ръчно.";
      case "MISSING_ADDRESS":
        return "Попълнете адреса на обекта и създайте обекта ръчно към съществуващия клиент.";
      case "INVALID_EIK":
        return "Проверете ЕИК-а; поправете в CRM ако контролната цифра е грешна.";
      default:
        return "Прегледайте суровите данни и коригирайте ръчно в CRM.";
    }
  };

  const lines = [header];
  for (const row of rows) {
    const raw = (row.rawData ?? {}) as Record<string, unknown>;
    const name = cell(raw, "firmName");
    const eik = cell(raw, "eikRaw");
    const siteAddress = cell(raw, "siteAddress");
    const firmAddress = cell(raw, "firmAddress");
    const area = cell(raw, "area", "areas");
    const sector = cell(raw, "sector", "sectors");
    const phone = cell(raw, "phone", "phones");
    const email = cell(raw, "email");
    const contact = cell(raw, "contactPerson", "contactPersons");
    const notes = cell(raw, "notes");

    lines.push(
      [
        String(row.rowNumber),
        csvEscape(ENTITY_BG[row.entityType] ?? row.entityType),
        csvEscape(ISSUE_BG[row.issue] ?? row.issue),
        csvEscape(row.issue),
        csvEscape(name),
        csvEscape(eik),
        csvEscape(siteAddress),
        csvEscape(firmAddress),
        csvEscape(area),
        csvEscape(sector),
        csvEscape(phone),
        csvEscape(email),
        csvEscape(contact),
        csvEscape(notes),
        csvEscape(actionFor(row.issue, row.entityType)),
      ].join(","),
    );
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  // UTF-8 BOM so Excel on Windows opens Cyrillic correctly.
  writeFileSync(REVIEW_CSV, `\uFEFF${lines.join("\n")}\n`, "utf8");
  return { path: REVIEW_CSV, rows: rows.length };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to wipe/commit in production");
    process.exit(1);
  }

  loadEnvFiles();
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to wipe/commit in production");
    process.exit(1);
  }

  const env = parseEnv();
  const prisma = createAppPrisma(env.DATABASE_URL);
  const imports = new ImportService(prisma as unknown as PrismaService);

  try {
    await wipeDomainData(prisma);

    await runWithActorContextAsync(
      {
        source: "cli",
        actorUserId: null,
        actorLabel: "cli:task26-commit-real-import",
        requestId: null,
        ip: null,
      },
      async () => {
        const { readFileSync } = await import("node:fs");
        const buffer = readFileSync(WORKBOOK);
        console.log(`Dry-run: ${basename(WORKBOOK)}`);
        const dry = await imports.dryRun(buffer, basename(WORKBOOK));
        console.log("Dry-run summary:", JSON.stringify(dry, null, 2));

        if (dry.stats.clientsCreated < 500 || dry.stats.sitesCreated < 570) {
          throw new Error(
            `Unexpected dry-run counts: clients=${dry.stats.clientsCreated} sites=${dry.stats.sitesCreated}`,
          );
        }

        console.log(`Commit batch ${dry.id}…`);
        const committed = await imports.commit(dry.id);
        console.log("Commit summary:", JSON.stringify(committed, null, 2));

        if (committed.status !== ImportBatchStatus.COMMITTED) {
          throw new Error(`Expected COMMITTED, got ${committed.status}`);
        }

        const dbClients = await prisma.client.count({
          where: { importBatchId: committed.id },
        });
        const dbSites = await prisma.site.count({
          where: { importBatchId: committed.id },
        });
        const totalClients = await prisma.client.count();
        const totalSites = await prisma.site.count();
        const totalInvoices = await prisma.invoice.count();
        const manual = await prisma.importReviewRow.count({
          where: {
            batchId: committed.id,
            resolution: ImportResolution.MANUAL_REQUIRED,
          },
        });

        const csv = await writeManualReviewCsv(prisma, committed.id);

        const report = {
          batchId: committed.id,
          status: committed.status,
          committedStats: committed.stats,
          db: {
            clientsWithBatch: dbClients,
            sitesWithBatch: dbSites,
            totalClients,
            totalSites,
            totalInvoices,
            manualRequiredRows: manual,
          },
          reviewCsv: csv,
        };
        writeFileSync(
          resolve(EVIDENCE_DIR, "commit-report.json"),
          JSON.stringify(report, null, 2),
          "utf8",
        );
        console.log(JSON.stringify(report, null, 2));
      },
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
