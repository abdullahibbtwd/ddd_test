/**
 * Task 34 — offline sync replays: every queued create carries a client UUID and
 * a retry returns the first result instead of creating a second row.
 */
import {
  ClientKind,
  createId,
  ErrorCode,
  Role,
  ServiceType,
  todayInSofia,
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
import { configureCompanyProfile } from "./helpers/company-profile";

const password = "correct-horse-battery";

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

describe("Task 34 offline sync idempotency", () => {
  let ctx: AuthTestContext;
  let fieldId: string;
  let fieldCookies: Record<string, string>;
  let siteId: string;
  let productId: string;
  let pointId: string;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();

    const areaId = createId();
    const siteTypeId = createId();
    const clientId = createId();
    const officeId = createId();
    fieldId = createId();
    siteId = createId();
    productId = createId();
    pointId = createId();

    await ctx.db.prisma.area.create({ data: { id: areaId, name: "A", isActive: true } });
    await ctx.db.prisma.siteType.create({
      data: { id: siteTypeId, name: "Офис", isActive: true },
    });
    const hash = await hashPassword(password);
    const now = new Date();
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: fieldId,
          email: "field-t34@test.local",
          name: "Field T34",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: now,
          isActive: true,
        },
        {
          id: officeId,
          email: "office-t34@test.local",
          name: "Office T34",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: now,
          isActive: true,
        },
      ],
    });
    await ctx.db.prisma.userArea.create({
      data: { id: createId(), userId: fieldId, areaId },
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: officeId });

    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name: "Client T34",
        nameNormalized: "client t34",
        eik: "204506043",
        vatNumber: "BG204506043",
        registeredAddress: "Адрес 1",
        legalRepresentative: "МОЛ",
        email: "t34@example.com",
      },
    });
    await ctx.db.prisma.site.create({
      data: { id: siteId, clientId, areaId, siteTypeId, name: "Site T34", address: "ул. 1" },
    });
    await ctx.db.prisma.product.create({
      data: {
        id: productId,
        name: "Product T34",
        formulation: "LIQUID",
        defaultUnit: "ML",
        createdById: officeId,
      },
    });
    await ctx.db.prisma.monitoringPoint.create({
      data: {
        id: pointId,
        siteId,
        label: "Т1",
        type: "NEOT",
        active: true,
        createdById: officeId,
      },
    });

    const login = await ctx.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { email: "field-t34@test.local", password },
    });
    expect(login.statusCode).toBe(200);
    fieldCookies = parseCookies(getSetCookie(login));
  }, 60_000);

  function post(url: string, payload: object) {
    return ctx.inject({
      method: "POST",
      url,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload,
    });
  }

  async function createVisit(): Promise<string> {
    const res = await post("/api/visits", {
      siteId,
      visitDate: todayInSofia(new Date()),
      treatmentType: ServiceType.INSECT_CONTROL,
      chargedAmount: 100,
      employees: [{ userId: fieldId, role: "LEAD" }],
      clientMutationId: createId(),
    });
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  }

  it("replaying the whole offline sequence twice creates each record once", async () => {
    const visitBody = {
      siteId,
      visitDate: todayInSofia(new Date()),
      treatmentType: ServiceType.INSECT_CONTROL,
      chargedAmount: 100,
      employees: [{ userId: fieldId, role: "LEAD" }],
      clientMutationId: createId(),
    };
    const productBody = {
      productId,
      quantity: "2.500",
      unit: "ML",
      clientMutationId: createId(),
    };
    const checksBody = {
      checks: [{ pointId, status: "ACTIVITY", notes: "следи" }],
      clientMutationId: createId(),
    };
    const invoiceBody = { clientMutationId: createId() };
    const cashBody = {
      amount: "60.00",
      paidAt: todayInSofia(new Date()),
      clientMutationId: createId(),
    };

    const counterBefore = await ctx.db.prisma.invoiceCounter.findUniqueOrThrow({
      where: { id: "default" },
    });

    const statuses: number[][] = [];
    const ids: string[][] = [];
    for (let round = 0; round < 2; round += 1) {
      const visit = await post("/api/visits", visitBody);
      const visitId = visit.json().id as string;
      const product = await post(`/api/visits/${visitId}/products`, productBody);
      const checks = await post(`/api/visits/${visitId}/point-checks/batch`, checksBody);
      const invoice = await post(`/api/visits/${visitId}/issue-invoice`, invoiceBody);
      const cash = await post(`/api/visits/${visitId}/payments`, cashBody);
      statuses.push([
        visit.statusCode,
        product.statusCode,
        checks.statusCode,
        invoice.statusCode,
        cash.statusCode,
      ]);
      ids.push([
        visitId,
        product.json().id,
        checks.json().items[0].id,
        invoice.json().invoiceId,
        cash.json().id,
      ]);
      expect(invoice.json().number).toMatch(/^\d{10}$/);
    }

    expect(statuses[0]).toEqual([201, 201, 201, 201, 201]);
    expect(statuses[1]).toEqual([200, 200, 200, 200, 200]);
    expect(ids[1]).toEqual(ids[0]);

    const visitId = ids[0]![0]!;
    const products = await ctx.db.prisma.visitProduct.findMany({ where: { visitId } });
    expect(products).toHaveLength(1);
    expect(products[0]!.quantity.toString()).toBe("2.5");
    expect(await ctx.db.prisma.monitoringPointCheck.count({ where: { visitId } })).toBe(1);
    expect(await ctx.db.prisma.invoiceVisit.count({ where: { visitId } })).toBe(1);
    expect(await ctx.db.prisma.payment.count({ where: { invoiceId: ids[0]![3]! } })).toBe(1);

    const counterAfter = await ctx.db.prisma.invoiceCounter.findUniqueOrThrow({
      where: { id: "default" },
    });
    expect(Number(counterAfter.nextValue) - Number(counterBefore.nextValue)).toBe(1);
  });

  it("a product replay after the invoice froze the visit still returns the first row", async () => {
    const visitId = await createVisit();
    const body = { productId, quantity: "1.000", unit: "ML", clientMutationId: createId() };
    const first = await post(`/api/visits/${visitId}/products`, body);
    expect(first.statusCode).toBe(201);

    const issued = await post(`/api/visits/${visitId}/issue-invoice`, {
      clientMutationId: createId(),
    });
    expect(issued.statusCode).toBe(201);

    const replay = await post(`/api/visits/${visitId}/products`, body);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(first.json().id);

    const fresh = await post(`/api/visits/${visitId}/products`, {
      ...body,
      clientMutationId: createId(),
    });
    expect(fresh.statusCode).toBe(409);
    expect(fresh.json().code).toBe(ErrorCode.VISIT_PRODUCTS_FROZEN);
  });

  it("a key reused with a different body is rejected with 409", async () => {
    const visitId = await createVisit();
    const key = createId();
    const first = await post(`/api/visits/${visitId}/products`, {
      productId,
      quantity: "1.000",
      unit: "ML",
      clientMutationId: key,
    });
    expect(first.statusCode).toBe(201);

    const reused = await post(`/api/visits/${visitId}/products`, {
      productId,
      quantity: "3.000",
      unit: "ML",
      clientMutationId: key,
    });
    expect(reused.statusCode).toBe(409);
    expect(reused.json().code).toBe(ErrorCode.IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY);

    const crossKind = await post(`/api/visits/${visitId}/issue-invoice`, {
      clientMutationId: key,
    });
    expect(crossKind.statusCode).toBe(409);
    expect(await ctx.db.prisma.invoiceVisit.count({ where: { visitId } })).toBe(0);
  });

  it("concurrent retries of the same product add do not double the quantity", async () => {
    const visitId = await createVisit();
    const body = { productId, quantity: "1.000", unit: "ML", clientMutationId: createId() };
    const results = await Promise.all(
      Array.from({ length: 4 }, () => post(`/api/visits/${visitId}/products`, body)),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.json().id)).size).toBe(1);

    const rows = await ctx.db.prisma.visitProduct.findMany({ where: { visitId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.quantity.toString()).toBe("1");
  });

  it("concurrent retries of the same invoice issue burn one number", async () => {
    const visitId = await createVisit();
    const body = { clientMutationId: createId() };
    const results = await Promise.all(
      Array.from({ length: 3 }, () => post(`/api/visits/${visitId}/issue-invoice`, body)),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 200, 201]);
    expect(new Set(results.map((r) => r.json().number)).size).toBe(1);
    expect(await ctx.db.prisma.invoice.count()).toBe(1);
  });
});
