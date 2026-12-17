import {
  ClientKind,
  createId,
  ImportBatchStatus,
  ImportEntityType,
  ImportIssue,
  ImportResolution,
  InvoiceStatus,
  Role,
  ServiceType,
  SiteStatus,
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
const ORIGIN = "http://localhost:5173";

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

describe("Task 31 final QA fixes", () => {
  let ctx: AuthTestContext;
  let adminCookies: Record<string, string>;
  let officeCookies: Record<string, string>;
  let fieldCookies: Record<string, string>;
  let areaId: string;
  let siteTypeId: string;
  let clientId: string;
  let siteId: string;
  let adminId: string;
  let officeId: string;
  let fieldId: string;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  async function login(email: string): Promise<Record<string, string>> {
    const res = await ctx.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { origin: ORIGIN },
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    return parseCookies(getSetCookie(res));
  }

  function hdr(cookies: Record<string, string>) {
    return {
      origin: ORIGIN,
      cookie: cookieHeader(cookies),
    };
  }

  beforeEach(async () => {
    await ctx.db.resetDb();
    areaId = createId();
    siteTypeId = createId();
    clientId = createId();
    siteId = createId();
    adminId = createId();
    officeId = createId();
    fieldId = createId();
    const hash = await hashPassword(password);

    await ctx.db.prisma.area.create({
      data: { id: areaId, name: "Център", isActive: true },
    });
    await ctx.db.prisma.siteType.create({
      data: { id: siteTypeId, name: "Офис", isActive: true },
    });
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name: "Тест Клиент ЕООД",
        nameNormalized: "test klient",
        eik: "175074752",
        vatNumber: "BG175074752",
        registeredAddress: "гр. София, ул. Тест 1",
        legalRepresentative: "Иван Иванов",
        email: "billing@test31.local",
        isActive: true,
      },
    });
    await ctx.db.prisma.site.create({
      data: {
        id: siteId,
        clientId,
        areaId,
        siteTypeId,
        name: "Обект Тест",
        address: "ул. Тест 1",
        status: SiteStatus.ACTIVE,
      },
    });
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: adminId,
          email: "admin-t31@test.local",
          name: "Admin T31",
          role: Role.ADMIN,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: officeId,
          email: "office-t31@test.local",
          name: "Office T31",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: fieldId,
          email: "field-t31@test.local",
          name: "Field T31",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await ctx.db.prisma.userArea.create({
      data: { id: createId(), userId: fieldId, areaId },
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
    adminCookies = await login("admin-t31@test.local");
    officeCookies = await login("office-t31@test.local");
    fieldCookies = await login("field-t31@test.local");
  });

  it("M6: POST /api/invoices/:id/cancel cancels an issued invoice with reason (ADMIN only)", async () => {
    const created = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload: {
        clientId,
        siteId,
        lines: [
          {
            description: "Месечна обработка",
            quantity: "1.000",
            unitPrice: "100.00",
            vatRate: "20.00",
          },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    const invoiceId = created.json().id as string;

    const issued = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/issue`,
      headers: hdr(officeCookies),
      payload: {},
    });
    expect(issued.statusCode).toBe(200);

    // FIELD cannot cancel
    const forbidden = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/cancel`,
      headers: hdr(fieldCookies),
      payload: { reason: "Грешна фактура" },
    });
    expect(forbidden.statusCode).toBe(403);

    // OFFICE cannot cancel an issued invoice
    const officeDenied = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/cancel`,
      headers: hdr(officeCookies),
      payload: { reason: "Дублирана фактура по грешка" },
    });
    expect(officeDenied.statusCode).toBe(403);

    // Reason is required (>= 3 chars)
    const badReason = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/cancel`,
      headers: hdr(adminCookies),
      payload: { reason: "ab" },
    });
    expect(badReason.statusCode).toBe(400);

    // ADMIN can cancel with a valid reason
    const cancelled = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/cancel`,
      headers: hdr(adminCookies),
      payload: { reason: "Дублирана фактура по грешка" },
    });
    expect(cancelled.statusCode).toBe(200);
    const body = cancelled.json();
    expect(body.status).toBe(InvoiceStatus.CANCELLED);
    expect(body.cancelReason).toBe("Дублирана фактура по грешка");
    expect(body.cancelledAt).toBeTruthy();
    expect(body.cancelledBy).toBe(adminId);

    // Cancelling again returns 409 CONFLICT
    const second = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/cancel`,
      headers: hdr(adminCookies),
      payload: { reason: "Втори опит" },
    });
    expect(second.statusCode).toBe(409);
  });

  it("N4: creating or updating an invoice from a visit populates siteId and areaId", async () => {
    const visitRes = await ctx.inject({
      method: "POST",
      url: "/api/visits",
      headers: hdr(officeCookies),
      payload: {
        siteId,
        visitDate: todayInSofia(new Date()),
        treatmentType: ServiceType.INSECT_CONTROL,
        chargedAmount: 80,
        rateIncludesVat: false,
        employees: [{ userId: fieldId, role: "LEAD" }],
        clientMutationId: createId(),
      },
    });
    expect(visitRes.statusCode).toBe(201);
    const visitId = visitRes.json().id as string;

    // Create invoice with visitIds (no explicit siteId)
    const invRes = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload: {
        clientId,
        visitIds: [visitId],
      },
    });
    expect(invRes.statusCode).toBe(201);
    const inv = invRes.json();
    expect(inv.siteId).toBe(siteId);
    expect(inv.areaId).toBe(areaId);
  });

  it("N1: GET /api/import/review returns only COMMITTED batch rows when both DRY_RUN and COMMITTED exist", async () => {
    const dryBatchId = createId();
    const commitBatchId = createId();

    await ctx.db.prisma.importBatch.createMany({
      data: [
        {
          id: dryBatchId,
          filename: "rambo.xlsx",
          status: ImportBatchStatus.DRY_RUN,
          stats: {
            clientsCreated: 0,
            clientsUpdated: 0,
            clientsSkipped: 1,
            sitesCreated: 0,
            sitesUpdated: 0,
            sitesSkipped: 0,
            reviewRows: 1,
            manualReviewRows: 1,
          },
        },
        {
          id: commitBatchId,
          filename: "rambo.xlsx",
          status: ImportBatchStatus.COMMITTED,
          stats: {
            clientsCreated: 0,
            clientsUpdated: 0,
            clientsSkipped: 1,
            sitesCreated: 0,
            sitesUpdated: 0,
            sitesSkipped: 0,
            reviewRows: 1,
            manualReviewRows: 1,
          },
        },
      ],
    });

    await ctx.db.prisma.importReviewRow.createMany({
      data: [
        {
          id: createId(),
          batchId: dryBatchId,
          rowNumber: 10,
          entityType: ImportEntityType.CLIENT,
          rawData: { firmName: "Dry Run Firm" },
          issue: ImportIssue.MISSING_EIK,
          resolution: ImportResolution.MANUAL_REQUIRED,
        },
        {
          id: createId(),
          batchId: commitBatchId,
          rowNumber: 10,
          entityType: ImportEntityType.CLIENT,
          rawData: { firmName: "Commit Firm" },
          issue: ImportIssue.MISSING_EIK,
          resolution: ImportResolution.MANUAL_REQUIRED,
        },
      ],
    });

    const listRes = await ctx.inject({
      method: "GET",
      url: "/api/import/review",
      headers: hdr(adminCookies),
    });
    expect(listRes.statusCode).toBe(200);
    const data = listRes.json();
    expect(data.total).toBe(1);
    expect(data.items).toHaveLength(1);
    expect(data.items[0].batchId).toBe(commitBatchId);
  });
});
