/* eslint-disable no-restricted-syntax -- executes the migration SQL text itself against a throwaway test database */
import { createId } from "@ddcrm/shared";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startTestDb, type TestDb } from "./helpers/db";

let db: TestDb;
beforeAll(async () => { db = await startTestDb(); }, 180_000);
afterAll(async () => { await db?.stop(); });

/**
 * Regression for migration 20261202090000_task23_qa_highs: the site_id/area_id
 * backfill touches ISSUED invoices, which trg_invoices_reject_issued_mutation
 * protects (site_id is in its immutable column set). The migration must disable
 * that trigger around the backfill, otherwise `migrate deploy` fails on any
 * database that already has issued invoices linked to visits.
 */
it("backfill statements work with issued invoices (fixed) and fail without disabling trigger (control)", async () => {
  const p = db.prisma;
  const sql = readFileSync(resolve(process.cwd(), "prisma/migrations/20261202090000_task23_qa_highs/migration.sql"), "utf8");
  const start = sql.indexOf('-- Issued invoices are immutable');
  const end = sql.indexOf('CREATE INDEX "invoices_site_id_issued_at_idx"');
  const block = sql.slice(start, end);
  const u = createId(), a = createId(), st = createId(), c = createId(), s = createId(), inv = createId(), v = createId();
  await p.user.create({ data: { id: u, email: "u@x.l", name: "u", role: "ADMIN", passwordHash: "x", passwordChangedAt: new Date() } });
  await p.area.create({ data: { id: a, name: "A", isActive: true } });
  await p.siteType.create({ data: { id: st, name: "T", isActive: true } });
  await p.client.create({ data: { id: c, kind: "COMPANY", name: "C", nameNormalized: "c", eik: "175074752", isActive: true } });
  await p.site.create({ data: { id: s, clientId: c, areaId: a, siteTypeId: st, name: "S", address: "x", status: "ACTIVE" } });
  await p.visit.create({ data: { id: v, siteId: s, visitDate: new Date("2026-01-05"), treatmentType: "OTHER", chargedAmount: "1.00", rateIncludesVat: true, status: "ACTIVE", createdById: u, clientMutationId: createId(), employees: { create: { id: createId(), userId: u, roleOnVisit: "LEAD" } } } });
  await p.invoice.create({ data: { id: inv, number: "0000000001", status: "ISSUED", documentType: "INVOICE", clientId: c, issuedAt: new Date(), issuedById: u, billingMonth: new Date("2026-01-01"), dueDate: new Date("2026-02-01"), clientLegalName: "C", clientEik: "1", clientVatNumber: "", clientRegisteredAddress: "x", clientLegalRepresentative: "y", netAmount: "1.00", vatAmount: "0.20", grossAmount: "1.20", createdById: u } });
  await p.invoiceVisit.create({ data: { id: createId(), invoiceId: inv, visitId: v } });

  // control: raw statements without DISABLE
  const control = block.replace(/ALTER TABLE "invoices" (DISABLE|ENABLE) TRIGGER[^;]*;/g, "");
  await expect(p.$executeRawUnsafe(`BEGIN; ${control}; COMMIT;`)).rejects.toThrow();
  // fixed
  await p.$executeRawUnsafe(block);
  const row = await p.invoice.findUniqueOrThrow({ where: { id: inv } });
  expect(row.siteId).toBe(s);
  expect(row.areaId).toBe(a);
  // trigger re-enabled
  await expect(p.$executeRawUnsafe(`UPDATE invoices SET site_id = NULL WHERE id = '${inv}'::uuid`)).rejects.toThrow();
});
