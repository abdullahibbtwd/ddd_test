import {
  AgreementServiceType,
  ClientKind,
  createId,
  ErrorCode,
  EXPIRY_THRESHOLD_DAYS,
  NotificationKind,
  Role,
  ServiceType,
  SiteStatus,
  todayInSofia,
} from "@ddcrm/shared";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { isoDateToDate } from "../src/common/date-string";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";
import { configureCompanyProfile } from "./helpers/company-profile";
import {
  E2E_T24_TAG,
  seedTask24Fixtures,
  T24_AGING_BUCKETS,
  T24_PRODUCT,
  type Task24Fixtures,
} from "../scripts/lib/task24-seed";

const password = "correct-horse-battery";
const ORIGIN = "http://localhost:5173";
const evidenceDir = resolve(process.cwd(), "../../docs/evidence/task-24");

type Line = { description: string; quantity: string; unitPrice: string; vatRate: string };

type InvoiceJson = {
  id: string;
  number: string | null;
  status: string;
  documentType: string;
  grossAmount: string;
  issuedAt: string | null;
  dueDate: string | null;
  siteId: string | null;
  lines: Array<{ lineNo: number; vatRate: string }>;
};

type LedgerEntry = {
  id: string;
  amount: string;
  kind?: string;
  relatedHandoverId?: string | null;
  reason?: string | null;
};

type LedgerJson = {
  employees: Array<{
    employeeId: string;
    collected: string;
    handedOver: string;
    outstanding: string;
    days: Array<{
      date: string;
      collected: string;
      handedOver: string;
      reversed?: string;
      entries?: LedgerEntry[];
    }>;
  }>;
};

type OutstandingReport = {
  items: Array<{ invoiceId: string; outstanding: string; agingBucket: string | null }>;
  totals: Record<string, string>;
  total: number;
};

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

function plusDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM-DD → dd.mm.yyyy */
function bg(day: string): string {
  const [y, m, d] = day.split("-");
  return `${d}.${m}.${y}`;
}

const cents = (v: string): number => Math.round(Number(v) * 100);

async function pdfText(bytes: Buffer): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return Array.isArray(text) ? text.join(" ") : text;
}

const squash = (s: string) => s.replace(/\s+/g, " ");

describe("Task 24 defect reproduction (API)", () => {
  let ctx: AuthTestContext;
  let areaId: string;
  let siteTypeId: string;
  let clientId: string;
  let siteId: string;
  let adminId: string;
  let officeId: string;
  let fieldId: string;
  let adminCookies: Record<string, string>;
  let officeCookies: Record<string, string>;
  let fieldCookies: Record<string, string>;
  let fx: Task24Fixtures;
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
    if (ctx) await stopAuthTestApp(ctx);
  });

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
    fieldId = createId();
    const hash = await hashPassword(password);
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: adminId,
          email: "admin-t24@test.local",
          name: "Admin T24",
          role: Role.ADMIN,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: officeId,
          email: "office-t24@test.local",
          name: "Office T24",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: fieldId,
          email: "field-t24@test.local",
          name: "Field T24",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
    adminCookies = await login("admin-t24@test.local");
    officeCookies = await login("office-t24@test.local");
    fieldCookies = await login("field-t24@test.local");
    // Seed helper doubles as the Playwright seed (scripts/seed-e2e-users.ts).
    fx = await seedTask24Fixtures(ctx.db.prisma, {
      officeUserId: officeId,
      fieldUserId: fieldId,
      siteTypeId,
    });
  });

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  const line = (net = "100.00", vatRate = "20"): Line => ({
    description: "Услуга",
    quantity: "1.000",
    unitPrice: net,
    vatRate,
  });

  function postInvoice(payload: Record<string, unknown>) {
    return ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload,
    });
  }

  async function createIssued(lines: Line[]): Promise<InvoiceJson> {
    const draft = await postInvoice({ clientId, lines });
    expect(draft.statusCode).toBe(201);
    const issued = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${(draft.json() as InvoiceJson).id}/issue`,
      headers: hdr(officeCookies),
      payload: {},
    });
    expect(issued.statusCode).toBe(200);
    return issued.json() as InvoiceJson;
  }

  // -------------------------------------------------------------------------
  // D8 — VAT rate whitelist
  // -------------------------------------------------------------------------

  describe("D8 — only 0 / 9 / 20 % VAT", () => {
    it("create: rate 7 → 422 INVALID_VAT_RATE {lineIndex, rate}; 20 → 201", async () => {
      const bad = await postInvoice({ clientId, lines: [line("10.00", "20"), line("10.00", "7")] });
      expect(bad.statusCode).toBe(422);
      expect(bad.json()).toMatchObject({
        code: ErrorCode.INVALID_VAT_RATE,
        details: { lineIndex: 1, rate: "7" },
      });
      expect(await ctx.db.prisma.invoice.count({ where: { clientId } })).toBe(0);

      const ok = await postInvoice({ clientId, lines: [line("100.00", "20")] });
      expect(ok.statusCode).toBe(201);
      const nine = await postInvoice({ clientId, lines: [line("100.00", "9")] });
      expect(nine.statusCode).toBe(201);
      const zero = await postInvoice({
        clientId,
        lines: [{ ...line("100.00", "0"), vatBasis: "чл. 113, ал. 9 ЗДДС (освободена доставка)" }],
      });
      expect(zero.statusCode).toBe(201);

      dumps.d8_create = { badStatus: bad.statusCode, badBody: bad.json(), okStatus: ok.statusCode };
    });

    it("update draft: rate 7 → 422; credit & debit notes validate lines too", async () => {
      const draft = (await postInvoice({ clientId, lines: [line()] })).json() as InvoiceJson;
      const patch = await ctx.inject({
        method: "PATCH",
        url: `/api/invoices/${draft.id}`,
        headers: hdr(officeCookies),
        payload: { lines: [line("5.00", "20"), line("5.00", "10")] },
      });
      expect(patch.statusCode).toBe(422);
      expect(patch.json()).toMatchObject({
        code: ErrorCode.INVALID_VAT_RATE,
        details: { lineIndex: 1, rate: "10" },
      });
      const patchOk = await ctx.inject({
        method: "PATCH",
        url: `/api/invoices/${draft.id}`,
        headers: hdr(officeCookies),
        payload: { lines: [line("5.00", "9")] },
      });
      expect(patchOk.statusCode).toBe(200);

      const issued = await createIssued([line("100.00")]);
      const credit = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${issued.id}/credit-note`,
        headers: hdr(officeCookies),
        payload: { referencesInvoiceId: issued.id, reason: "грешка", lines: [line("1.00", "7")] },
      });
      expect(credit.statusCode).toBe(422);
      expect(credit.json().code).toBe(ErrorCode.INVALID_VAT_RATE);
      const debit = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${issued.id}/debit-note`,
        headers: hdr(officeCookies),
        payload: { referencesInvoiceId: issued.id, reason: "доплащане", lines: [line("1.00", "7")] },
      });
      expect(debit.statusCode).toBe(422);
      expect(debit.json()).toMatchObject({
        code: ErrorCode.INVALID_VAT_RATE,
        details: { lineIndex: 0, rate: "7" },
      });
      dumps.d8_update = { patch: patch.json(), credit: credit.json(), debit: debit.json() };
    });
  });

  // -------------------------------------------------------------------------
  // D11 — service report product details
  // -------------------------------------------------------------------------

  describe("D11 — service report PDF lists product permit / antidote / ventilation / exposure", () => {
    it("PDF text contains all four fields for the used product", async () => {
      const res = await ctx.inject({
        method: "GET",
        url: `/api/visits/${fx.reportVisitId}/service-report`,
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const text = squash(await pdfText(res.rawPayload));
      expect(text).toContain(T24_PRODUCT.name);
      expect(text).toContain(T24_PRODUCT.permitNumber);
      expect(text).toContain(T24_PRODUCT.antidote);
      expect(text).toContain(T24_PRODUCT.ventilationPeriod);
      expect(text).toContain(T24_PRODUCT.exposurePeriod);
      expect(text).toContain("Антидот");
      expect(text).toContain("Проветряване");
      expect(text).toContain("Експозиция");
      dumps.d11 = { pdfTextSample: text.slice(0, 900) };
    }, 60_000);
  });

  // -------------------------------------------------------------------------
  // D12 — invoice PDF due date / payment method / dd.mm.yyyy
  // -------------------------------------------------------------------------

  describe("D12 — invoice PDF", () => {
    it("shows «Дата на падеж» + «Начин на плащане» in dd.mm.yyyy, no ISO dates", async () => {
      const aging = fx.aging["0_30"]!;
      const res = await ctx.inject({
        method: "GET",
        url: `/api/invoices/${aging.invoiceId}/pdf`,
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const text = squash(await pdfText(res.rawPayload));
      expect(text).toContain(`Дата на падеж: ${bg(aging.dueDate)}`);
      expect(text).toContain("Начин на плащане: Банков превод");
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      // Issue date also dd.mm.yyyy.
      expect(text).toMatch(/Дата: \d{2}\.\d{2}\.\d{4}/);
      dumps.d12 = { dueDate: aging.dueDate, expected: bg(aging.dueDate), textSample: text.slice(0, 700) };
    }, 60_000);

    it("defaults «Начин на плащане» to Банков превод when the client has no preferred method; due date = issued + 30", async () => {
      const issued = await createIssued([line("100.00")]);
      const res = await ctx.inject({
        method: "GET",
        url: `/api/invoices/${issued.id}/pdf`,
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const text = squash(await pdfText(res.rawPayload));
      const due = plusDays(todayInSofia(new Date(issued.issuedAt!)), 30);
      expect(issued.dueDate).toBe(due);
      expect(text).toContain(`Дата на падеж: ${bg(due)}`);
      expect(text).toContain("Начин на плащане: Банков превод");
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }, 60_000);
  });

  // -------------------------------------------------------------------------
  // D27 — cash handover reversal
  // -------------------------------------------------------------------------

  describe("D27 — cash handover reversal", () => {
    async function collect(amount: string) {
      const res = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${fx.aging["not_due"]!.invoiceId}/payments`,
        headers: hdr(officeCookies),
        payload: { amount, method: "CASH", paidAt: fx.today, collectedByUserId: fieldId },
      });
      expect(res.statusCode).toBe(201);
    }

    function ledger(employeeId = fieldId) {
      return ctx.inject({
        method: "GET",
        url: `/api/reports/cash-ledger?employeeId=${employeeId}`,
        headers: hdr(officeCookies),
      });
    }

    it("reverse → negative REVERSAL row next to the original; net = arithmetic sum; second reverse 409", async () => {
      await collect("100.00");
      const before = (await (await ledger()).json()) as LedgerJson;
      expect(before.employees[0]).toMatchObject({
        collected: "100.00",
        handedOver: "50.00",
        outstanding: "50.00",
      });

      const rev = await ctx.inject({
        method: "POST",
        url: `/api/cash-handovers/${fx.handoverId}/reverse`,
        headers: hdr(officeCookies),
        payload: { amount: "30.00", reason: "Сгрешена сума" },
      });
      expect(rev.statusCode).toBe(201);
      const revBody = rev.json() as {
        handover: LedgerEntry & { employeeId: string; createdById: string };
        collected: string;
        handedOver: string;
        outstanding: string;
      };
      expect(revBody.handover).toMatchObject({
        kind: "REVERSAL",
        amount: "-30.00",
        relatedHandoverId: fx.handoverId,
        reason: "Сгрешена сума",
        employeeId: fieldId,
        createdById: officeId,
      });
      // handed over 50 − 30 reversed = 20 → outstanding grows back to 80.
      expect(revBody).toMatchObject({ collected: "100.00", handedOver: "20.00", outstanding: "80.00" });

      const after = (await (await ledger()).json()) as LedgerJson;
      const emp = after.employees[0]!;
      expect(emp).toMatchObject({ collected: "100.00", handedOver: "20.00", outstanding: "80.00" });
      const day = emp.days.find((d) => d.date === fx.today)!;
      const entries = day.entries ?? [];
      expect(entries.map((e) => [e.kind, e.amount]).sort()).toEqual([
        ["HANDOVER", "50.00"],
        ["REVERSAL", "-30.00"],
      ]);
      expect(entries.find((e) => e.kind === "REVERSAL")!.relatedHandoverId).toBe(fx.handoverId);
      expect(day.handedOver).toBe("20.00");
      expect(day.reversed).toBe("-30.00");
      const sum = entries.reduce((acc, e) => acc + cents(e.amount), 0);
      expect(sum).toBe(cents(emp.handedOver));

      // CASH report agrees (reversal = negative handover).
      const cashReport = await ctx.inject({
        method: "GET",
        url: `/api/reports/CASH?employeeId=${fieldId}`,
        headers: hdr(officeCookies),
      });
      expect(cashReport.statusCode).toBe(200);
      expect((cashReport.json() as { totals: Record<string, string> }).totals).toMatchObject({
        collected: "100.00",
        handedOver: "20.00",
        net: "80.00",
      });

      // Original is untouched (immutable); exactly one reversal row.
      expect(
        (await ctx.db.prisma.cashHandover.findUniqueOrThrow({ where: { id: fx.handoverId } })).amount.toString(),
      ).toBe("50");
      expect(await ctx.db.prisma.cashHandoverReversal.count({ where: { handoverId: fx.handoverId } })).toBe(1);

      const again = await ctx.inject({
        method: "POST",
        url: `/api/cash-handovers/${fx.handoverId}/reverse`,
        headers: hdr(adminCookies),
        payload: { amount: "10.00", reason: "Втори опит" },
      });
      expect(again.statusCode).toBe(409);
      expect(again.json().code).toBe(ErrorCode.HANDOVER_ALREADY_REVERSED);
      expect(await ctx.db.prisma.cashHandoverReversal.count()).toBe(1);

      dumps.d27 = { before, reverse: revBody, after, secondReverse: again.json() };
    });

    it("validation + RBAC: >original → 400, short reason → 400, unknown id → 404, FIELD → 403", async () => {
      const url = `/api/cash-handovers/${fx.handoverId}/reverse`;
      const tooMuch = await ctx.inject({
        method: "POST",
        url,
        headers: hdr(officeCookies),
        payload: { amount: "50.01", reason: "Твърде много" },
      });
      expect(tooMuch.statusCode).toBe(400);
      const shortReason = await ctx.inject({
        method: "POST",
        url,
        headers: hdr(officeCookies),
        payload: { amount: "10.00", reason: "ab" },
      });
      expect(shortReason.statusCode).toBe(400);
      const missing = await ctx.inject({
        method: "POST",
        url: `/api/cash-handovers/${createId()}/reverse`,
        headers: hdr(officeCookies),
        payload: { amount: "10.00", reason: "Няма такъв" },
      });
      expect(missing.statusCode).toBe(404);
      const forbidden = await ctx.inject({
        method: "POST",
        url,
        headers: hdr(fieldCookies),
        payload: { amount: "10.00", reason: "Не мога" },
      });
      expect(forbidden.statusCode).toBe(403);
      // Full reversal by ADMIN works and zeroes the handed-over total.
      const full = await ctx.inject({
        method: "POST",
        url,
        headers: hdr(adminCookies),
        payload: { amount: "50.00", reason: "Пълно сторниране" },
      });
      expect(full.statusCode).toBe(201);
      expect(full.json()).toMatchObject({ handedOver: "0.00" });
    });
  });

  // -------------------------------------------------------------------------
  // D19 — invoice list filters
  // -------------------------------------------------------------------------

  describe("D19 — invoice list type / client filters", () => {
    it("filters by type (documentType), clientId and status", async () => {
      // Other client's invoice + a debit note on a T24 invoice.
      const other = await createIssued([line("10.00")]);
      const parent = fx.aging["31_60"]!.invoiceId;
      const debit = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${parent}/debit-note`,
        headers: hdr(officeCookies),
        payload: {
          referencesInvoiceId: parent,
          reason: "доплащане",
          lines: [line("5.00", "20")],
        },
      });
      expect(debit.statusCode).toBe(201);
      const debitId = (debit.json() as InvoiceJson).id;

      const list = async (qs: string) => {
        const res = await ctx.inject({
          method: "GET",
          url: `/api/invoices?pageSize=100&${qs}`,
          headers: hdr(officeCookies),
        });
        expect(res.statusCode).toBe(200);
        return res.json() as {
          total: number;
          items: Array<{ id: string; documentType: string; clientId: string; status: string }>;
        };
      };

      const debits = await list("type=DEBIT_NOTE");
      expect(debits.items.map((i) => i.id)).toEqual([debitId]);

      const t24Invoices = await list(`type=INVOICE&status=ISSUED&clientId=${fx.clientId}`);
      expect(t24Invoices.total).toBe(T24_AGING_BUCKETS.length);
      expect(t24Invoices.items.every((i) => i.documentType === "INVOICE" && i.clientId === fx.clientId)).toBe(
        true,
      );

      const otherOnly = await list(`clientId=${clientId}`);
      expect(otherOnly.items.map((i) => i.id)).toEqual([other.id]);

      const credits = await list("type=CREDIT_NOTE");
      expect(credits.total).toBe(0);

      const all = await list("");
      expect(all.items.some((i) => i.documentType === "DEBIT_NOTE")).toBe(true);
      expect(all.items.some((i) => i.documentType === "INVOICE")).toBe(true);

      const bad = await ctx.inject({
        method: "GET",
        url: "/api/invoices?type=NOPE",
        headers: hdr(officeCookies),
      });
      expect(bad.statusCode).toBe(400);

      dumps.d19 = {
        debitOnly: debits.total,
        t24Invoices: t24Invoices.total,
        otherOnly: otherOnly.total,
        credits: credits.total,
      };
    });
  });

  // -------------------------------------------------------------------------
  // D23 — global visits list filters
  // -------------------------------------------------------------------------

  describe("D23 — visits list areaId / employeeId + list columns", () => {
    it("filters by area and employee; items carry client + area names", async () => {
      // A visit in the OTHER area, led by the office user.
      const otherVisitId = createId();
      await ctx.db.prisma.visit.create({
        data: {
          id: otherVisitId,
          siteId,
          visitDate: isoDateToDate(fx.today),
          treatmentType: ServiceType.RODENT_CONTROL,
          chargedAmount: "40.00",
          rateIncludesVat: true,
          createdById: officeId,
          clientMutationId: createId(),
          employees: { create: { id: createId(), userId: officeId, roleOnVisit: "LEAD" } },
        },
      });

      type VisitRow = {
        id: string;
        site: { id: string; name: string; clientName?: string; areaId?: string; areaName?: string };
        employees: Array<{ userId: string }>;
      };
      const list = async (qs: string) => {
        const res = await ctx.inject({
          method: "GET",
          url: `/api/visits?pageSize=100&${qs}`,
          headers: hdr(officeCookies),
        });
        expect(res.statusCode).toBe(200);
        return (res.json() as { total: number; items: VisitRow[] }).items;
      };

      const byArea = await list(`areaId=${fx.areaId}`);
      expect(byArea.map((v) => v.id).sort()).toEqual([fx.freeVisitId, fx.reportVisitId].sort());
      for (const v of byArea) {
        expect(v.site).toMatchObject({
          clientName: "E2E T24 Клиент",
          areaId: fx.areaId,
          areaName: "Я Task24 E2E Район",
        });
      }

      const otherArea = await list(`areaId=${areaId}`);
      expect(otherArea.map((v) => v.id)).toEqual([otherVisitId]);
      expect(otherArea[0]!.site).toMatchObject({ clientName: "Дефект Клиент", areaName: "Център" });

      const byEmployee = await list(`employeeId=${fieldId}`);
      expect(byEmployee.map((v) => v.id).sort()).toEqual([fx.freeVisitId, fx.reportVisitId].sort());
      expect(byEmployee.every((v) => v.employees.some((e) => e.userId === fieldId))).toBe(true);

      const byOffice = await list(`employeeId=${officeId}`);
      expect(byOffice.map((v) => v.id)).toEqual([otherVisitId]);

      const combined = await list(`areaId=${areaId}&employeeId=${fieldId}`);
      expect(combined).toEqual([]);

      const unfiltered = await list("");
      expect(unfiltered).toHaveLength(3);

      dumps.d23 = { byArea: byArea.length, otherArea: otherArea.length, byEmployee: byEmployee.length };
    });
  });

  // -------------------------------------------------------------------------
  // D30 — agreements display status; expirations exclude RENEWED / not-yet-due food
  // -------------------------------------------------------------------------

  describe("D30 — agreements", () => {
    it("displayStatus EXPIRING within 30 days; RENEWED/ACTIVE as expected", async () => {
      const res = await ctx.inject({
        method: "GET",
        url: "/api/agreements?pageSize=100",
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const items = (
        res.json() as {
          items: Array<{ id: string; status: string; storedStatus: string; displayStatus: string }>;
        }
      ).items;
      const byId = new Map(items.map((i) => [i.id, i]));
      expect(byId.get(fx.agreementExpiringId)).toMatchObject({
        storedStatus: "ACTIVE",
        displayStatus: "EXPIRING",
      });
      expect(byId.get(fx.agreementFarId)).toMatchObject({ displayStatus: "ACTIVE" });
      expect(byId.get(fx.agreementRenewedId)).toMatchObject({
        storedStatus: "RENEWED",
        displayStatus: "RENEWED",
      });

      const one = await ctx.inject({
        method: "GET",
        url: `/api/agreements/${fx.agreementExpiringId}`,
        headers: hdr(officeCookies),
      });
      expect(one.json().displayStatus).toBe("EXPIRING");

      // /expiring excludes RENEWED even though it expires inside the window.
      const expiring = await ctx.inject({
        method: "GET",
        url: "/api/agreements/expiring?days=30",
        headers: hdr(officeCookies),
      });
      expect(expiring.statusCode).toBe(200);
      const expIds = (expiring.json() as { items: Array<{ id: string }> }).items.map((i) => i.id);
      expect(expIds).toContain(fx.agreementExpiringId);
      expect(expIds).not.toContain(fx.agreementRenewedId);
      expect(expIds).not.toContain(fx.agreementFarId);
      dumps.d30_agreements = { displayStatuses: items.map((i) => [i.id, i.displayStatus]), expIds };
    });

    it("EXPIRATIONS report excludes RENEWED agreements and food schedules not yet due", async () => {
      const res = await ctx.inject({
        method: "GET",
        url: "/api/reports/EXPIRATIONS?kinds=AGREEMENT,FOOD&pageSize=100",
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const items = (res.json() as { items: Array<{ kind: string; entityId: string }> }).items;
      const ids = items.map((i) => i.entityId);
      expect(ids).toContain(fx.agreementExpiringId);
      expect(ids).toContain(fx.agreementFarId);
      expect(ids).not.toContain(fx.agreementRenewedId);
      expect(ids).toContain(fx.foodDueId);
      expect(ids).not.toContain(fx.foodNotDueId);

      // Explicit future window cannot resurrect a not-yet-due food entry.
      const future = await ctx.inject({
        method: "GET",
        url: `/api/reports/EXPIRATIONS?kinds=FOOD&from=${fx.today}&to=${plusDays(fx.today, 90)}`,
        headers: hdr(officeCookies),
      });
      expect(future.statusCode).toBe(200);
      expect((future.json() as { items: unknown[] }).items).toEqual([]);
      dumps.d30_expirations = { ids };
    });
  });

  // -------------------------------------------------------------------------
  // D31 — aging buckets
  // -------------------------------------------------------------------------

  describe("D31 — outstanding aging", () => {
    it("every open row lands in one bucket (incl. not_due); buckets sum to total", async () => {
      const res = await ctx.inject({
        method: "GET",
        url: "/api/reports/OUTSTANDING?pageSize=100",
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as OutstandingReport;
      expect(body.total).toBe(T24_AGING_BUCKETS.length);

      for (const spec of T24_AGING_BUCKETS) {
        const fixture = fx.aging[spec.bucket]!;
        const row = body.items.find((i) => i.invoiceId === fixture.invoiceId)!;
        expect(row.agingBucket).toBe(spec.bucket);
        expect(row.outstanding).toBe(fixture.gross);
      }
      expect(body.totals).toMatchObject({
        outstanding: "1800.00",
        not_due: "120.00",
        "0_30": "240.00",
        "31_60": "360.00",
        "61_90": "480.00",
        "90_plus": "600.00",
      });
      const bucketSum = ["not_due", "0_30", "31_60", "61_90", "90_plus"].reduce(
        (acc, k) => acc + cents(body.totals[k]!),
        0,
      );
      expect(bucketSum).toBe(cents(body.totals.outstanding!));
      expect(body.items.every((i) => i.agingBucket !== null)).toBe(true);

      // Partial payment on a not_due invoice shrinks that bucket only.
      const pay = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${fx.aging["not_due"]!.invoiceId}/payments`,
        headers: hdr(officeCookies),
        payload: { amount: "20.00", method: "BANK_TRANSFER", paidAt: fx.today },
      });
      expect(pay.statusCode).toBe(201);
      const after = (
        await ctx.inject({
          method: "GET",
          url: "/api/reports/OUTSTANDING?pageSize=100",
          headers: hdr(officeCookies),
        })
      ).json() as OutstandingReport;
      expect(after.totals).toMatchObject({ outstanding: "1780.00", not_due: "100.00", "90_plus": "600.00" });
      dumps.d31 = { totals: body.totals, rows: body.items.map((i) => [i.invoiceId, i.agingBucket]) };
    });
  });

  // -------------------------------------------------------------------------
  // D32 — export audit labels
  // -------------------------------------------------------------------------

  describe("D32 — report export audit label", () => {
    async function exportAudit(kind: string) {
      const res = await ctx.inject({
        method: "GET",
        url: `/api/reports/${kind}/export?format=excel&from=2020-01-01&to=2030-12-31`,
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      const rows = await ctx.db.prisma.auditLog.findMany({
        where: { action: "EXPORT", entityType: "reports", entityId: kind },
        orderBy: { occurredAt: "desc" },
      });
      expect(rows.length).toBeGreaterThanOrEqual(1);
      return rows[0]!.meta as Record<string, unknown>;
    }

    it("REVENUE / CASH / PRODUCTS → «Експорт на справка · <вид>», non-PII (no READ_PII)", async () => {
      const labels: Record<string, string> = {
        REVENUE: "Приходи",
        CASH: "Каса",
        PRODUCTS: "Продукти",
      };
      const out: Record<string, unknown> = {};
      for (const [kind, kindLabel] of Object.entries(labels)) {
        const meta = await exportAudit(kind);
        expect(meta).toMatchObject({
          kind,
          pii: false,
          label: "Експорт на справка",
          kindLabel,
          labelFull: `Експорт на справка · ${kindLabel}`,
          entityTypeLabel: "Справка",
        });
        expect(JSON.stringify(meta)).not.toContain("лични данни");
        out[kind] = meta;
      }
      expect(await ctx.db.prisma.auditLog.count({ where: { action: "READ_PII" } })).toBe(0);
      dumps.d32 = out;
    });

    it("EXPIRATIONS keeps the personal-data label and READ_PII", async () => {
      const employeeId = createId();
      await ctx.db.prisma.clientEmployee.create({
        data: {
          id: employeeId,
          clientId,
          siteId,
          fullName: "Служител ЛД",
          jobTitle: "Готвач",
          createdById: officeId,
        },
      });
      await ctx.db.prisma.healthCertificate.create({
        data: {
          id: createId(),
          clientEmployeeId: employeeId,
          lastCertifiedAt: isoDateToDate(plusDays(fx.today, -300)),
          nextRenewalAt: isoDateToDate(plusDays(fx.today, 20)),
          createdById: officeId,
        },
      });
      const meta = await exportAudit("EXPIRATIONS");
      expect(meta).toMatchObject({
        kind: "EXPIRATIONS",
        pii: true,
        label: "Експорт на лични данни",
        kindLabel: "Срокове",
      });
      expect(await ctx.db.prisma.auditLog.count({ where: { action: "READ_PII" } })).toBeGreaterThanOrEqual(1);
      dumps.d32_expirations = meta;
    });
  });

  // -------------------------------------------------------------------------
  // Parking lot 1 — 409 SITE_ALREADY_INVOICED_FOR_MONTH
  // -------------------------------------------------------------------------

  describe("Parking 1 — visit-derived invoice when a batch invoice exists", () => {
    it("409 SITE_ALREADY_INVOICED_FOR_MONTH (no site_id NULL fallback); free site still works", async () => {
      const res = await postInvoice({ clientId: fx.clientId, visitIds: [fx.freeVisitId] });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({
        code: ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH,
        details: {
          siteId: fx.batchSiteId,
          billingMonth: fx.batchBillingMonth,
          conflictingInvoiceId: fx.batchInvoiceId,
        },
      });
      expect(await ctx.db.prisma.invoiceVisit.count({ where: { visitId: fx.freeVisitId } })).toBe(0);
      expect(
        await ctx.db.prisma.invoice.count({ where: { siteId: fx.batchSiteId, documentType: "INVOICE" } }),
      ).toBe(1);
      expect(await ctx.db.prisma.invoice.count({ where: { siteId: null, status: "DRAFT" } })).toBe(0);

      // Explicit siteId collides the same way.
      const explicit = await postInvoice({
        clientId: fx.clientId,
        siteId: fx.batchSiteId,
        lines: [line()],
      });
      expect(explicit.statusCode).toBe(409);
      expect(explicit.json().code).toBe(ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH);

      // Another site (no batch invoice) → fine; its second invoice for the month → 409.
      const ok = await postInvoice({ clientId: fx.clientId, visitIds: [fx.reportVisitId] });
      expect(ok.statusCode).toBe(201);
      expect((ok.json() as InvoiceJson).siteId).toBe(fx.reportSiteId);
      const second = await postInvoice({ clientId: fx.clientId, siteId: fx.reportSiteId, lines: [line()] });
      expect(second.statusCode).toBe(409);
      expect(second.json().code).toBe(ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH);

      dumps.parking1 = { visitDerived: res.json(), explicit: explicit.json(), second: second.json() };
    });
  });

  // -------------------------------------------------------------------------
  // Parking lot 2 — sweep noEmail
  // -------------------------------------------------------------------------

  describe("Parking 2 — notifications sweep noEmail", () => {
    const AS_OF = "2026-06-15";

    async function seedSweepFixtures() {
      expect([...EXPIRY_THRESHOLD_DAYS]).toContain(7);
      await ctx.db.prisma.agreement.create({
        data: {
          id: createId(),
          clientId,
          siteId,
          serviceType: AgreementServiceType.SMS,
          signedAt: isoDateToDate("2025-06-22"),
          expiresAt: isoDateToDate(plusDays(AS_OF, 7)),
          contractValue: "100.00",
          status: "ACTIVE",
          notes: `${E2E_T24_TAG}:sweep`,
          createdById: officeId,
        },
      });
    }

    type SweepResult = { created: number; emails: number; byKind: Record<string, number> };

    it("body { noEmail: true } creates notifications but enqueues no email", async () => {
      await seedSweepFixtures();
      const res = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}`,
        headers: hdr(adminCookies),
        payload: { noEmail: true },
      });
      expect(res.statusCode).toBe(200);
      const result = res.json() as SweepResult;
      expect(result.created).toBeGreaterThan(0);
      expect(result.byKind[NotificationKind.AGREEMENT_EXPIRING]).toBeGreaterThan(0);
      expect(result.emails).toBe(0);
      expect(await ctx.db.prisma.notification.count()).toBeGreaterThan(0);
      expect(await ctx.db.prisma.emailEvent.count()).toBe(0);
      dumps.parking2_body = result;
    });

    it("query ?noEmail=true behaves the same", async () => {
      await seedSweepFixtures();
      const res = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}&noEmail=true`,
        headers: hdr(adminCookies),
      });
      expect(res.statusCode).toBe(200);
      expect((res.json() as SweepResult).emails).toBe(0);
      expect(await ctx.db.prisma.emailEvent.count()).toBe(0);
      expect(await ctx.db.prisma.notification.count()).toBeGreaterThan(0);
    });

    it("control: without the flag the same sweep enqueues emails", async () => {
      await seedSweepFixtures();
      const res = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}`,
        headers: hdr(adminCookies),
      });
      expect(res.statusCode).toBe(200);
      const result = res.json() as SweepResult;
      expect(result.emails).toBeGreaterThan(0);
      expect(await ctx.db.prisma.emailEvent.count()).toBe(result.emails);
      dumps.parking2_control = result;
    });
  });
});
