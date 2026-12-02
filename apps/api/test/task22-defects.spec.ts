import {
  ClientKind,
  createId,
  ErrorCode,
  Role,
  ServiceType,
  SiteStatus,
  SubscriptionFrequency,
  todayInSofia,
  QUEUE_NAMES,
} from "@ddcrm/shared";
import { getQueueToken } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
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
import {
  configureCompanyProfile,
  FORBIDDEN_OLD_SUPPLIER_STRINGS,
  REAL_SUPPLIER,
} from "./helpers/company-profile";

const password = "correct-horse-battery";
const ORIGIN = "http://localhost:5173";
const ZERO_VAT_BASIS = "чл. 113, ал. 9 ЗДДС";
const evidenceDir = resolve(process.cwd(), "../../docs/evidence/task-22");

type Line = {
  description: string;
  quantity: string;
  unitPrice: string;
  vatRate: string;
  vatBasis?: string | null;
};

type InvoiceJson = {
  id: string;
  number: string | null;
  status: string;
  netAmount: string;
  vatAmount: string;
  grossAmount: string;
  outstanding?: string;
  siteId: string | null;
  lines: Array<{
    lineNo: number;
    unitPrice: string;
    vatRate: string;
    vatAmount: string;
    lineTotal: string;
    vatBasis: string | null;
  }>;
  creditNotes?: Array<{ id: string; number: string | null; grossAmount: string }>;
};

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

async function pdfText(bytes: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return Array.isArray(text) ? text.join(" ") : text;
}

const squash = (s: string) => s.replace(/\s+/g, " ");

describe("Task 22 defect reproduction (QA reviewer steps)", () => {
  let ctx: AuthTestContext;
  let invoiceEmailQueue: Queue;
  let areaId: string;
  let siteTypeId: string;
  let clientId: string;
  let siteId: string;
  let adminId: string;
  let officeId: string;
  let adminCookies: Record<string, string>;
  let officeCookies: Record<string, string>;
  const dumps: Record<string, unknown> = {};

  const hdr = (c: Record<string, string>) => ({ origin: ORIGIN, cookie: cookieHeader(c) });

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

  beforeAll(async () => {
    ctx = await startAuthTestApp();
    invoiceEmailQueue = ctx.app.get<Queue>(getQueueToken(QUEUE_NAMES.INVOICE_EMAIL));
    await invoiceEmailQueue.pause();
  }, 180_000);

  afterAll(async () => {
    try {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(
        resolve(evidenceDir, "defect-tests.json"),
        JSON.stringify(dumps, null, 2),
        "utf8",
      );
    } catch {
      /* evidence is best-effort */
    }
    await invoiceEmailQueue?.resume().catch(() => undefined);
    if (ctx) await stopAuthTestApp(ctx);
  });

  /** Seeds users/client/site; company profile stays at the migration placeholder. */
  beforeEach(async () => {
    await ctx.db.resetDb();
    areaId = createId();
    await ctx.db.prisma.area.create({ data: { id: areaId, name: "Център", isActive: true } });
    siteTypeId = createId();
    await ctx.db.prisma.siteType.create({ data: { id: siteTypeId, name: "Офис", isActive: true } });
    clientId = createId();
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name: "Дефект Клиент",
        nameNormalized: "defekt klient",
        eik: "175074752",
        vatNumber: "BG175074752",
        registeredAddress: "София",
        legalRepresentative: "Иван",
        isActive: true,
      },
    });
    siteId = createId();
    await ctx.db.prisma.site.create({
      data: {
        id: siteId,
        clientId,
        areaId,
        siteTypeId,
        name: "Обект А",
        address: "ул. А 1",
        status: SiteStatus.ACTIVE,
      },
    });
    adminId = createId();
    officeId = createId();
    const hash = await hashPassword(password);
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: adminId,
          email: "admin-t22@test.local",
          name: "Admin T22",
          role: Role.ADMIN,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: officeId,
          email: "office-t22@test.local",
          name: "Office T22",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    adminCookies = await login("admin-t22@test.local");
    officeCookies = await login("office-t22@test.local");
  });

  async function createDraft(lines: Line[]): Promise<InvoiceJson> {
    const res = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload: { clientId, lines },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as InvoiceJson;
  }

  async function issue(id: string) {
    return ctx.inject({
      method: "POST",
      url: `/api/invoices/${id}/issue`,
      headers: hdr(officeCookies),
      payload: {},
    });
  }

  async function createIssued(lines: Line[]): Promise<InvoiceJson> {
    const draft = await createDraft(lines);
    const res = await issue(draft.id);
    expect(res.statusCode).toBe(200);
    return res.json() as InvoiceJson;
  }

  async function getInvoice(id: string): Promise<InvoiceJson> {
    const res = await ctx.inject({
      method: "GET",
      url: `/api/invoices/${id}`,
      headers: hdr(officeCookies),
    });
    expect(res.statusCode).toBe(200);
    return res.json() as InvoiceJson;
  }

  function creditNote(invoiceId: string, lines: Line[], reason = "корекция") {
    return ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/credit-note`,
      headers: hdr(officeCookies),
      payload: { referencesInvoiceId: invoiceId, reason, lines },
    });
  }

  function pay(invoiceId: string, amount: string) {
    return ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/payments`,
      headers: hdr(officeCookies),
      payload: { amount, method: "BANK_TRANSFER", paidAt: todayInSofia(new Date()) },
    });
  }

  const gross144: Line = {
    description: "Услуга",
    quantity: "1.000",
    unitPrice: "120.00",
    vatRate: "20",
  };
  const credit = (net: string): Line => ({
    description: "Кредит",
    quantity: "1.000",
    unitPrice: net,
    vatRate: "20",
  });

  describe("D1 — credit notes", () => {
    beforeEach(async () => {
      await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
    });

    it("partial credit: outstanding reflects credit, original stays ISSUED, cumulative cap enforced", async () => {
      const inv = await createIssued([gross144]);
      expect(inv.grossAmount).toBe("144.00");

      const c1 = await creditNote(inv.id, [credit("20.00")]);
      expect(c1.statusCode).toBe(201);
      expect(c1.json().grossAmount).toBe("24.00");

      const afterC1 = await getInvoice(inv.id);
      expect(afterC1.status).toBe("ISSUED");
      expect(afterC1.outstanding).toBe("120.00");
      expect(afterC1.creditNotes).toHaveLength(1);
      expect(afterC1.creditNotes![0]!.grossAmount).toBe("24.00");

      // Cap vs outstanding: after credit 24, remaining creditable is 120.
      // Paying 120 leaves outstanding 0 — further credit must be rejected
      // (payments + credits may not exceed gross).
      const p = await pay(inv.id, "120.00");
      expect(p.statusCode).toBe(201);
      const afterPay = await getInvoice(inv.id);
      expect(afterPay.outstanding).toBe("0.00");
      expect(afterPay.status).toBe("ISSUED");

      const overAfterPay = await creditNote(inv.id, [credit("20.00")]);
      expect(overAfterPay.statusCode).toBe(409);
      expect(overAfterPay.json().code).toBe(ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL);
      expect(await getInvoice(inv.id)).toMatchObject({
        status: "ISSUED",
        outstanding: "0.00",
      });
      expect((await getInvoice(inv.id)).creditNotes).toHaveLength(1);

      // Gross-only over-credit still 409 when unpaid.
      const inv2 = await createIssued([gross144]);
      const over200 = await creditNote(inv2.id, [credit("200.00")]);
      expect(over200.statusCode).toBe(409);
      expect(over200.json().code).toBe(ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL);

      // Boundary: 144 gross → pay 120 → credit exactly 24 OK; second credit 409.
      const inv3 = await createIssued([gross144]);
      expect((await pay(inv3.id, "120.00")).statusCode).toBe(201);
      const exact = await creditNote(inv3.id, [credit("20.00")]);
      expect(exact.statusCode).toBe(201);
      expect(exact.json().grossAmount).toBe("24.00");
      expect((await getInvoice(inv3.id)).outstanding).toBe("0.00");
      const overExact = await creditNote(inv3.id, [credit("20.00")]);
      expect(overExact.statusCode).toBe(409);
      expect(overExact.json().code).toBe(ErrorCode.CREDIT_NOTE_EXCEEDS_ORIGINAL);

      dumps.d1Partial = {
        afterFirstCredit: afterC1,
        afterPayment: afterPay,
        overAfterPay: { status: overAfterPay.statusCode, body: overAfterPay.json() },
        over200: { status: over200.statusCode, body: over200.json() },
        boundaryExactThenOver: {
          exact: { status: exact.statusCode, body: exact.json() },
          over: { status: overExact.statusCode, body: overExact.json() },
        },
      };
    });

    it("full credit: original CANCELLED_BY_CREDIT_NOTE; further payments rejected", async () => {
      const inv = await createIssued([
        { description: "Услуга", quantity: "1.000", unitPrice: "83.33", vatRate: "20" },
      ]);
      expect(inv.grossAmount).toBe("100.00");

      const full = await creditNote(inv.id, [credit("83.33")]);
      expect(full.statusCode).toBe(201);
      expect(full.json().grossAmount).toBe("100.00");

      const after = await getInvoice(inv.id);
      expect(after.status).toBe("CANCELLED_BY_CREDIT_NOTE");

      const late = await pay(inv.id, "1.00");
      expect(late.statusCode).toBe(409);
      expect(late.json().code).toBe(ErrorCode.INVOICE_NOT_ISSUED);
      expect(await ctx.db.prisma.payment.count({ where: { invoiceId: inv.id } })).toBe(0);

      dumps.d1Full = { after, latePayment: { status: late.statusCode, body: late.json() } };
    });
  });

  describe("D2 — subscription batch VAT split", () => {
    it("inclusive 90.00 @20% → net 75 / VAT 15 / gross 90; exclusive 90.00 @20% → net 90 / VAT 18 / gross 108", async () => {
      await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
      const siteB = createId();
      await ctx.db.prisma.site.create({
        data: {
          id: siteB,
          clientId,
          areaId,
          siteTypeId,
          name: "Обект Б",
          address: "ул. Б 2",
          status: SiteStatus.ACTIVE,
        },
      });
      for (const [sid, includes] of [
        [siteId, true],
        [siteB, false],
      ] as const) {
        await ctx.db.prisma.subscription.create({
          data: {
            id: createId(),
            siteId: sid,
            services: [ServiceType.INSECT_CONTROL],
            frequency: SubscriptionFrequency.MONTHLY,
            rate: "90.00",
            rateIncludesVat: includes,
            startDate: new Date("2026-01-01"),
            endDate: null,
          },
        });
      }

      const batch = await ctx.inject({
        method: "POST",
        url: "/api/invoices/batch",
        headers: hdr(officeCookies),
        payload: { month: "2026-09", dryRun: false },
      });
      expect(batch.statusCode).toBe(201);
      const ids = batch.json().createdIds as string[];
      expect(ids).toHaveLength(2);
      const drafts = await Promise.all(ids.map((id) => getInvoice(id)));
      const inclusive = drafts.find((d) => d.siteId === siteId)!;
      const exclusive = drafts.find((d) => d.siteId === siteB)!;

      expect(inclusive.lines).toHaveLength(1);
      expect(inclusive.lines[0]).toMatchObject({
        unitPrice: "75.00",
        vatAmount: "15.00",
        lineTotal: "75.00",
        vatRate: "20.00",
      });
      expect(inclusive.grossAmount).toBe("90.00");

      expect(exclusive.lines[0]).toMatchObject({
        unitPrice: "90.00",
        vatAmount: "18.00",
        lineTotal: "90.00",
      });
      expect(exclusive.netAmount).toBe("90.00");
      expect(exclusive.grossAmount).toBe("108.00");
      dumps.d2 = { inclusive, exclusive };
    });
  });

  describe("D5 — company profile (supplier identity)", () => {
    it("placeholder profile blocks issue (422); real profile issues; PDF shows real supplier only", async () => {
      const draft = await createDraft([gross144]);

      const blocked = await issue(draft.id);
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json().code).toBe(ErrorCode.COMPANY_PROFILE_NOT_SET);

      // OFFICE cannot manage the profile (ADMIN only).
      const officePatch = await ctx.inject({
        method: "PATCH",
        url: "/api/company-profile",
        headers: hdr(officeCookies),
        payload: { ...REAL_SUPPLIER },
      });
      expect(officePatch.statusCode).toBe(403);

      const getPlaceholder = await ctx.inject({
        method: "GET",
        url: "/api/company-profile",
        headers: hdr(adminCookies),
      });
      expect(getPlaceholder.statusCode).toBe(200);
      expect(getPlaceholder.json().isPlaceholder).toBe(true);

      const patch = await ctx.inject({
        method: "PATCH",
        url: "/api/company-profile",
        headers: hdr(adminCookies),
        payload: { ...REAL_SUPPLIER },
      });
      expect(patch.statusCode).toBe(200);
      expect(patch.json().isPlaceholder).toBe(false);
      expect(patch.json().updatedBy).toBe(adminId);

      const issued = await issue(draft.id);
      expect(issued.statusCode).toBe(200);

      const pdfRes = await ctx.inject({
        method: "GET",
        url: `/api/invoices/${draft.id}/pdf`,
        headers: hdr(officeCookies),
      });
      expect(pdfRes.statusCode).toBe(200);
      const text = squash(await pdfText(pdfRes.rawPayload));
      for (const bad of FORBIDDEN_OLD_SUPPLIER_STRINGS) {
        expect(text).not.toContain(bad);
      }
      // Old placeholder VAT number (the bare old EIK is a substring of every
      // 10-digit invoice number, so assert the VAT form instead).
      expect(text).not.toContain("BG000000000");
      expect(text).toContain(REAL_SUPPLIER.legalName);
      expect(text).toContain(REAL_SUPPLIER.eik);
      expect(text).toContain(REAL_SUPPLIER.iban);
      expect(text).toContain(REAL_SUPPLIER.bankName);
      dumps.d5 = {
        blocked: { status: blocked.statusCode, body: blocked.json() },
        patched: patch.json(),
        pdfTextSample: text.slice(0, 600),
      };
    });
  });

  describe("D6 — 0% VAT requires a legal basis at issue", () => {
    it("0% without vat_basis → 409 VAT_BASIS_REQUIRED; with basis issues and PDF prints it", async () => {
      await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
      const draft = await createDraft([
        { description: "Износ", quantity: "1.000", unitPrice: "50.00", vatRate: "0" },
      ]);
      expect(draft.lines[0]!.vatBasis).toBeNull();

      const rejected = await issue(draft.id);
      expect(rejected.statusCode).toBe(409);
      expect(rejected.json().code).toBe(ErrorCode.VAT_BASIS_REQUIRED);
      expect(rejected.json().details?.lineNos).toEqual([1]);

      const patch = await ctx.inject({
        method: "PATCH",
        url: `/api/invoices/${draft.id}`,
        headers: hdr(officeCookies),
        payload: {
          lines: [
            {
              description: "Износ",
              quantity: "1.000",
              unitPrice: "50.00",
              vatRate: "0",
              vatBasis: ZERO_VAT_BASIS,
            },
          ],
        },
      });
      expect(patch.statusCode).toBe(200);
      expect(patch.json().lines[0].vatBasis).toBe(ZERO_VAT_BASIS);

      const issued = await issue(draft.id);
      expect(issued.statusCode).toBe(200);

      const pdfRes = await ctx.inject({
        method: "GET",
        url: `/api/invoices/${draft.id}/pdf`,
        headers: hdr(officeCookies),
      });
      expect(pdfRes.statusCode).toBe(200);
      const text = squash(await pdfText(pdfRes.rawPayload));
      expect(text).toContain("ал. 9 ЗДДС");
      expect(text).toContain("чл. 113");
      dumps.d6 = {
        rejected: { status: rejected.statusCode, body: rejected.json() },
        issued: issued.json(),
        pdfTextSample: text.slice(0, 600),
      };
    });
  });

  describe("Outstanding report V2", () => {
    it("partial credit + partial payment → outstanding = gross − payments − credits (API, report, list)", async () => {
      await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
      const inv = await createIssued([gross144]);
      expect((await creditNote(inv.id, [credit("20.00")])).statusCode).toBe(201); // 24.00
      expect((await pay(inv.id, "50.00")).statusCode).toBe(201);

      // 144 − 50 − 24 = 70
      const detail = await getInvoice(inv.id);
      expect(detail.outstanding).toBe("70.00");

      const payments = await ctx.inject({
        method: "GET",
        url: `/api/invoices/${inv.id}/payments`,
        headers: hdr(officeCookies),
      });
      expect(payments.statusCode).toBe(200);
      expect(payments.json().outstanding).toBe("70.00");

      const outstanding = await ctx.inject({
        method: "GET",
        url: "/api/invoices/outstanding",
        headers: hdr(officeCookies),
      });
      expect(outstanding.statusCode).toBe(200);
      const row = (
        outstanding.json().items as Array<{ invoiceId: string; outstanding: string; paidSum: string }>
      ).find((r) => r.invoiceId === inv.id);
      expect(row).toBeDefined();
      expect(row!.outstanding).toBe("70.00");
      expect(row!.paidSum).toBe("50.00");

      const report = await ctx.inject({
        method: "GET",
        url: "/api/reports/OUTSTANDING",
        headers: hdr(officeCookies),
      });
      expect(report.statusCode).toBe(200);
      const reportRow = (
        report.json().items as Array<{ invoiceId: string; outstanding: string }>
      ).find((r) => r.invoiceId === inv.id);
      expect(reportRow?.outstanding).toBe("70.00");

      // Paying the remaining balance closes the invoice.
      expect((await pay(inv.id, "70.00")).statusCode).toBe(201);
      expect((await getInvoice(inv.id)).outstanding).toBe("0.00");
      // Over-paying by a cent is rejected.
      const over = await pay(inv.id, "0.01");
      expect(over.statusCode).toBe(422);
      expect(over.json().code).toBe(ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING);

      dumps.outstandingReport = { detail, reportRow, listRow: row };
    });
  });
});
