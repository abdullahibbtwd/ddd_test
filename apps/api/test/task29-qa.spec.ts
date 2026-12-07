import {
  ClientKind,
  createId,
  ErrorCode,
  Role,
  SiteStatus,
  todayInSofia,
} from "@ddcrm/shared";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";
import { configureCompanyProfile, REAL_SUPPLIER } from "./helpers/company-profile";

const password = "correct-horse-battery";
const ORIGIN = "http://localhost:5173";

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

async function pdfText(bytes: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return (Array.isArray(text) ? text.join(" ") : text).replace(/\s+/g, " ");
}

describe("Task 29 QA round 2", () => {
  let ctx: AuthTestContext;
  let officeCookies: Record<string, string>;
  let areaId: string;
  let siteTypeId: string;
  let siteId: string;
  let clientId: string;
  let officeId: string;
  let fieldId: string;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();
    areaId = createId();
    siteTypeId = createId();
    clientId = createId();
    siteId = createId();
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
        name: "QA Клиент",
        nameNormalized: "qa klient",
        eik: "175074752",
        vatNumber: "BG175074752",
        registeredAddress: "гр. София, ул. Клиент 1",
        legalRepresentative: "Иван Иванов",
        email: "billing@qa.test",
        isActive: true,
      },
    });
    await ctx.db.prisma.site.create({
      data: {
        id: siteId,
        clientId,
        areaId,
        siteTypeId,
        name: "Обект QA",
        address: "ул. QA 1",
        status: SiteStatus.ACTIVE,
      },
    });
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: officeId,
          email: "office-t29@test.local",
          name: "Office T29",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: fieldId,
          email: "field-t29@test.local",
          name: "Field T29",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: officeId });
    officeCookies = await login("office-t29@test.local");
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
    return { origin: ORIGIN, cookie: cookieHeader(cookies) };
  }

  it("PDF prints VAT Act lines and the supplier snapshot, not a later profile edit", async () => {
    const create = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload: {
        clientId,
        lines: [
          {
            description: "Дезинсекция",
            quantity: "1",
            unitPrice: "100.00",
            vatRate: "20",
          },
        ],
      },
    });
    expect(create.statusCode).toBe(201);
    const draftId = (create.json() as { id: string }).id;

    const issue = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${draftId}/issue`,
      headers: hdr(officeCookies),
      payload: {},
    });
    expect(issue.statusCode).toBe(200);

    const stored = await ctx.db.prisma.invoice.findUniqueOrThrow({
      where: { id: draftId },
    });
    expect(stored.supplierName).toBe(REAL_SUPPLIER.legalName);
    expect(stored.supplierEik).toBe(REAL_SUPPLIER.eik);
    expect(stored.supplierVat).toBe(REAL_SUPPLIER.vatNumber);
    expect(stored.supplierAddress).toBe(REAL_SUPPLIER.registeredAddress);
    expect(stored.supplierIban).toBe(REAL_SUPPLIER.iban);

    await ctx.db.prisma.companyProfile.update({
      where: { id: "default" },
      data: {
        legalName: "Сменена Фирма ЕООД",
        registeredAddress: "гр. Варна, ул. Нова 1",
        iban: "BG11AAAA00000000000000",
      },
    });

    const pdf = await ctx.inject({
      method: "GET",
      url: `/api/invoices/${draftId}/pdf`,
      headers: hdr(officeCookies),
    });
    expect(pdf.statusCode).toBe(200);
    const text = await pdfText(pdf.rawPayload);
    expect(text).toContain(REAL_SUPPLIER.legalName);
    expect(text).toContain(REAL_SUPPLIER.eik);
    expect(text).toContain(REAL_SUPPLIER.iban);
    expect(text).not.toContain("Сменена Фирма ЕООД");
    expect(text).not.toContain("BG11AAAA");
    expect(text).toContain("Дата на данъчното събитие:");
    expect(text).toContain("Начин на плащане: Банков превод");
    expect(text).toContain("Словом: Сто и двадесет евро");
    expect(text).toContain("Място на издаване: Пловдив");
    expect(text).not.toContain("Варна");
  }, 60_000);

  it("rejects a handover above the cash balance and records a visit collection", async () => {
    const today = todayInSofia(new Date());
    const created = await ctx.inject({
      method: "POST",
      url: "/api/visits",
      headers: hdr(officeCookies),
      payload: {
        siteId,
        visitDate: today,
        treatmentType: "INSECT_CONTROL",
        chargedAmount: 80,
        clientMutationId: createId(),
        employees: [{ userId: fieldId, role: "LEAD" }],
        amountCollected: 50,
        paymentMethod: "CASH",
      },
    });
    expect(created.statusCode).toBe(201);
    const visit = created.json() as {
      id: string;
      amountCollected: number;
      paymentMethod: string;
      paymentId: string;
    };
    expect(visit.amountCollected).toBe(50);
    expect(visit.paymentMethod).toBe("CASH");
    expect(visit.paymentId).toMatch(/^[0-9a-f-]{36}$/i);

    const payment = await ctx.db.prisma.payment.findUniqueOrThrow({
      where: { id: visit.paymentId },
    });
    expect(payment.visitId).toBe(visit.id);
    expect(payment.invoiceId).toBeNull();
    expect(payment.method).toBe("CASH");
    expect(Number(payment.amount)).toBe(50);
    expect(payment.collectedByUserId).toBe(fieldId);

    const over = await ctx.inject({
      method: "POST",
      url: "/api/cash-handovers",
      headers: hdr(officeCookies),
      payload: {
        employeeId: fieldId,
        amount: "520.00",
        handedOverAt: today,
        receivedByUserId: officeId,
      },
    });
    expect(over.statusCode).toBe(422);
    expect((over.json() as { code: string }).code).toBe(
      ErrorCode.CASH_HANDOVER_EXCEEDS_BALANCE,
    );

    const exact = await ctx.inject({
      method: "POST",
      url: "/api/cash-handovers",
      headers: hdr(officeCookies),
      payload: {
        employeeId: fieldId,
        amount: "50.00",
        handedOverAt: today,
        receivedByUserId: officeId,
      },
    });
    expect(exact.statusCode).toBe(201);
    expect((exact.json() as { outstanding: string }).outstanding).toBe("0.00");
  });

  it("rejects a visit collection when only one of the two fields is sent", async () => {
    const today = todayInSofia(new Date());
    const res = await ctx.inject({
      method: "POST",
      url: "/api/visits",
      headers: hdr(officeCookies),
      payload: {
        siteId,
        visitDate: today,
        treatmentType: "INSECT_CONTROL",
        chargedAmount: 80,
        clientMutationId: createId(),
        amountCollected: 50,
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
