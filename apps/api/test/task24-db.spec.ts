import { createId } from "@ddcrm/shared";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { startTestDb, type TestDb } from "./helpers/db";

const evidenceDir = resolve(process.cwd(), "../../docs/evidence/task-24");

describe("task 24 — cash_handover_reversals DB constraints", () => {
  let db: TestDb;
  let userId: string;
  let fieldId: string;
  let handoverId: string;
  const dumps: Record<string, unknown> = {};

  beforeAll(async () => {
    db = await startTestDb();
  }, 180_000);

  afterAll(async () => {
    try {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(resolve(evidenceDir, "db-tests.json"), JSON.stringify(dumps, null, 2), "utf8");
    } catch {
      /* best-effort */
    }
    await db.stop();
  });

  beforeEach(async () => {
    await db.resetDb();
    userId = createId();
    fieldId = createId();
    handoverId = createId();
    const passwordHash = await hashPassword("test-password-ok");
    await db.prisma.user.create({
      data: {
        id: userId,
        email: "t24-office@test.local",
        name: "Office",
        role: "OFFICE",
        passwordHash,
        passwordChangedAt: new Date(),
      },
    });
    await db.prisma.user.create({
      data: {
        id: fieldId,
        email: "t24-field@test.local",
        name: "Field",
        role: "FIELD",
        passwordHash,
        passwordChangedAt: new Date(),
      },
    });
    await db.prisma.cashHandover.create({
      data: {
        id: handoverId,
        employeeId: fieldId,
        amount: "50.00",
        handedOverAt: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`),
        receivedByUserId: userId,
        createdById: userId,
      },
    });
  });

  function insertReversal(opts: {
    id?: string;
    handover?: string;
    amount?: string;
    reason?: string;
    by?: string;
  }) {
    // eslint-disable-next-line no-restricted-syntax -- raw INSERT to exercise DB constraints
    return db.prisma.$executeRawUnsafe(`
      INSERT INTO cash_handover_reversals (id, handover_id, amount, reason, reversed_at, reversed_by)
      VALUES (
        '${opts.id ?? createId()}'::uuid, '${opts.handover ?? handoverId}'::uuid,
        ${opts.amount ?? "10.00"}, '${opts.reason ?? "Сгрешена сума"}', NOW(), '${opts.by ?? userId}'::uuid
      )
    `);
  }

  it("accepts one reversal; created_at defaults to now()", async () => {
    await insertReversal({});
    const rows = await db.prisma.cashHandoverReversal.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.createdAt).toBeInstanceOf(Date);
    expect(rows[0]!.amount.toString()).toBe("10");
    dumps.insert = { rows: rows.length };
  });

  it("FK: unknown handover_id and unknown reversed_by are rejected (23503)", async () => {
    await expect(insertReversal({ handover: createId() })).rejects.toThrow(/23503|foreign key/i);
    await expect(insertReversal({ by: createId() })).rejects.toThrow(/23503|foreign key/i);
  });

  it("unique: at most one reversal per handover (23505)", async () => {
    await insertReversal({});
    await expect(insertReversal({ amount: "5.00" })).rejects.toThrow(
      /23505|cash_handover_reversals_handover_uidx|unique/i,
    );
    expect(await db.prisma.cashHandoverReversal.count()).toBe(1);
    // eslint-disable-next-line no-restricted-syntax -- catalog lookup
    const idx = await db.prisma.$queryRawUnsafe<Array<{ indexdef: string }>>(
      `SELECT indexdef FROM pg_indexes WHERE indexname = 'cash_handover_reversals_handover_uidx'`,
    );
    expect(idx).toHaveLength(1);
    expect(idx[0]!.indexdef).toMatch(/UNIQUE/i);
    dumps.unique = idx[0];
  });

  it("CHECKs: amount > 0 and char_length(reason) >= 3 (23514)", async () => {
    await expect(insertReversal({ amount: "0" })).rejects.toThrow(/23514|check|amount/i);
    await expect(insertReversal({ amount: "-1.00" })).rejects.toThrow(/23514|check|amount/i);
    await expect(insertReversal({ reason: "ab" })).rejects.toThrow(/23514|check|reason/i);
    await insertReversal({ reason: "abc" });
    expect(await db.prisma.cashHandoverReversal.count()).toBe(1);
  });

  it("audit_attach: INSERT writes an audit_log row for cash_handover_reversals", async () => {
    const id = createId();
    await insertReversal({ id });
    const rows = await db.prisma.auditLog.findMany({
      where: { entityType: "cash_handover_reversals", entityId: id },
    });
    expect(rows.map((r) => r.action)).toContain("CREATE");
    dumps.audit = rows.map((r) => ({ action: r.action, entityType: r.entityType }));
  });

  it("ON DELETE RESTRICT: referenced handover cannot be deleted; handover immutability trigger unchanged", async () => {
    await insertReversal({});
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- immutable delete
      db.prisma.$executeRawUnsafe(`DELETE FROM cash_handovers WHERE id = '${handoverId}'::uuid`),
    ).rejects.toThrow(/23P02|23503|immutable|foreign key/i);
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- immutable update
      db.prisma.$executeRawUnsafe(`UPDATE cash_handovers SET amount = 1.00 WHERE id = '${handoverId}'::uuid`),
    ).rejects.toThrow(/23P02|immutable/i);
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- FK RESTRICT on users
      db.prisma.$executeRawUnsafe(`DELETE FROM users WHERE id = '${userId}'::uuid`),
    ).rejects.toThrow(/23503|foreign key|violates/i);
    // trigger still defined on cash_handovers
    // eslint-disable-next-line no-restricted-syntax -- catalog lookup
    const trg = await db.prisma.$queryRawUnsafe<Array<{ tgname: string }>>(
      `SELECT tgname FROM pg_trigger WHERE tgname = 'trg_cash_handovers_reject_mutation'`,
    );
    expect(trg).toHaveLength(1);
  });
});
