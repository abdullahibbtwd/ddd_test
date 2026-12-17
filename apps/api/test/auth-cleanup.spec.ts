import { createId, Role } from "@ddcrm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { deleteExpiredAuthSessions } from "../src/auth/cleanup-expired-sessions";
import { hashPassword } from "../src/auth/password";
import { startTestDb, type TestDb } from "./helpers/db";

describe("auth sessions cleanup", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await startTestDb();
  }, 180_000);

  afterAll(async () => {
    await db?.stop();
  });

  beforeEach(async () => {
    await db.resetDb();
  });

  it("deletes finished sessions older than 7 days and keeps live ones", async () => {
    const now = new Date("2026-11-20T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const user = await db.prisma.user.create({
      data: {
        id: createId(),
        email: "cleanup@example.com",
        name: "Cleanup",
        role: Role.ADMIN,
        passwordHash: await hashPassword("long-enough-password"),
        passwordChangedAt: now,
      },
    });

    const mk = async (extra: { expiresAt?: Date; rotatedAt?: Date; revokedAt?: Date }) =>
      db.prisma.authSession.create({
        data: {
          id: createId(),
          userId: user.id,
          familyId: createId(),
          tokenHash: createId(),
          familyStartedAt: now,
          expiresAt: extra.expiresAt ?? new Date("2099-01-01T00:00:00.000Z"),
          rotatedAt: extra.rotatedAt,
          revokedAt: extra.revokedAt,
        },
      });

    const liveAncient = await mk({ expiresAt: new Date(now.getTime() - 400 * day) });
    const rotatedRecent = await mk({ rotatedAt: new Date(now.getTime() - 3 * day) });
    const rotatedBorder = await mk({ rotatedAt: new Date(now.getTime() - 7 * day) });
    const rotatedOld = await mk({ rotatedAt: new Date(now.getTime() - 8 * day) });
    const revokedRecent = await mk({ revokedAt: new Date(now.getTime() - 3 * day) });
    const revokedOld = await mk({ revokedAt: new Date(now.getTime() - 8 * day) });

    const deleted = await deleteExpiredAuthSessions(db.prisma, 7, now);
    expect(deleted).toBe(2);

    const remaining = await db.prisma.authSession.findMany({ select: { id: true } });
    const ids = remaining.map((r) => r.id).sort();
    expect(ids).toEqual(
      [liveAncient.id, rotatedRecent.id, rotatedBorder.id, revokedRecent.id].sort(),
    );
    expect(ids).not.toContain(rotatedOld.id);
    expect(ids).not.toContain(revokedOld.id);

    expect(await deleteExpiredAuthSessions(db.prisma, 7, now)).toBe(0);
  });
});
