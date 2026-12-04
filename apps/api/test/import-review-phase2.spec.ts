import {
  ClientKind,
  createId,
  ImportBatchStatus,
  ImportEntityType,
  ImportIssue,
  ImportResolution,
  Role,
  SiteStatus,
} from "@ddcrm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";

const password = "correct-horse-battery";
const VALID_EIK = "175074752";

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

async function login(
  ctx: AuthTestContext,
  email: string,
): Promise<Record<string, string>> {
  const res = await ctx.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { origin: "http://localhost:5173" },
    payload: { email, password },
  });
  expect(res.statusCode).toBe(200);
  return parseCookies(getSetCookie(res));
}

describe("import review phase 2", () => {
  let ctx: AuthTestContext;
  let adminCookies: Record<string, string>;
  let clientId: string;
  let areaId: string;
  let siteTypeId: string;
  let batchId: string;
  let reviewId: string;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();

    for (const name of [
      "Ресторант",
      "Магазин",
      "Склад",
      "Хотел",
      "Училище",
      "Детска градина",
      "Производство",
      "Офис",
      "Друго",
    ]) {
      const id = createId();
      await ctx.db.prisma.siteType.create({
        data: { id, name, isActive: true },
      });
      if (name === "Ресторант") siteTypeId = id;
    }

    areaId = createId();
    await ctx.db.prisma.area.create({
      data: { id: areaId, name: "Лозенец", isActive: true },
    });

    clientId = createId();
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name: "Съществуващ Клиент ЕООД",
        nameNormalized: "sashtestvuvasht klient eood",
        eik: VALID_EIK,
        isActive: true,
      },
    });

    batchId = createId();
    await ctx.db.prisma.importBatch.create({
      data: {
        id: batchId,
        filename: "review-test.xlsx",
        status: ImportBatchStatus.DRY_RUN,
        stats: {
          clientsCreated: 0,
          clientsUpdated: 0,
          clientsSkipped: 0,
          sitesCreated: 0,
          sitesUpdated: 0,
          sitesSkipped: 1,
          reviewRows: 1,
          manualReviewRows: 1,
        },
      },
    });

    reviewId = createId();
    await ctx.db.prisma.importReviewRow.create({
      data: {
        id: reviewId,
        batchId,
        rowNumber: 42,
        entityType: ImportEntityType.SITE,
        issue: ImportIssue.CLIENT_NOT_FOUND,
        resolution: ImportResolution.MANUAL_REQUIRED,
        rawData: {
          firmName: "Нов Обект Ресторант",
          sector: "Ресторант",
          firmAddress: "ул. Фирмена 1",
          siteAddress: "ул. Обектна 99, София",
          eikRaw: "999999999",
          contactPerson: "Мария",
          phone: "0888111222",
          email: "site@example.com",
          area: "Лозенец",
          notes: "Ръчен преглед",
        },
      },
    });

    await ctx.db.prisma.user.create({
      data: {
        id: createId(),
        email: "review-admin@example.com",
        name: "review-admin",
        role: Role.ADMIN,
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        mustChangePassword: false,
      },
    });
    adminCookies = await login(ctx, "review-admin@example.com");
  }, 60_000);

  it("POST resolve with clientId creates site and marks RESOLVED; GET omits it", async () => {
    const before = await ctx.inject({
      method: "GET",
      url: "/api/import/review",
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(adminCookies),
      },
    });
    expect(before.statusCode).toBe(200);
    expect(before.json().total).toBe(1);
    expect(before.json().items[0].id).toBe(reviewId);

    const resolve = await ctx.inject({
      method: "POST",
      url: `/api/import/review/${reviewId}/resolve`,
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(adminCookies),
      },
      payload: { clientId },
    });
    expect(resolve.statusCode).toBe(200);
    const body = resolve.json();
    expect(body.clientId).toBe(clientId);
    expect(body.siteId).toBeTruthy();
    expect(body.review.resolution).toBe(ImportResolution.RESOLVED);

    const site = await ctx.db.prisma.site.findUnique({
      where: { id: body.siteId },
    });
    expect(site).not.toBeNull();
    expect(site!.clientId).toBe(clientId);
    expect(site!.address).toContain("Обектна 99");
    expect(site!.status).toBe(SiteStatus.ACTIVE);
    expect(site!.importBatchId).toBe(batchId);
    expect(site!.siteTypeId).toBe(siteTypeId);
    expect(site!.areaId).toBe(areaId);

    const after = await ctx.inject({
      method: "GET",
      url: "/api/import/review",
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(adminCookies),
      },
    });
    expect(after.statusCode).toBe(200);
    expect(after.json().total).toBe(0);
    expect(after.json().items).toEqual([]);
  });
});
