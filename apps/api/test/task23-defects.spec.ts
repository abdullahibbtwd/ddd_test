import {
  AgreementServiceType,
  BatchDueSkipReason,
  ClientKind,
  clientOutstanding,
  createId,
  ErrorCode,
  EXPIRY_THRESHOLD_DAYS,
  NotificationKind,
  Role,
  ServiceType,
  SiteStatus,
  SubscriptionFrequency,
  todayInSofia,
  VisitStatus,
} from "@ddcrm/shared";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { isoDateToDate } from "../src/common/date-string";
import { NotificationSweepService } from "../src/notifications/notification-sweep.service";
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
const evidenceDir = resolve(process.cwd(), "../../docs/evidence/task-23");

type Line = { description: string; quantity: string; unitPrice: string; vatRate: string };

type InvoiceJson = {
  id: string;
  number: string | null;
  status: string;
  netAmount: string;
  vatAmount: string;
  grossAmount: string;
  outstanding?: string;
  siteId: string | null;
  lines: Array<{ lineNo: number; description: string; unitPrice: string; lineTotal: string }>;
};

type OutstandingRow = {
  invoiceId: string;
  number: string;
  clientId: string;
  grossAmount: string;
  paidSum: string;
  outstanding: string;
  documentType: "INVOICE" | "DEBIT_NOTE";
  referencesInvoiceId: string | null;
};

type BatchJson = {
  created: number;
  skipped: number;
  siteIds: string[];
  createdIds?: string[];
  dueSkipped?: Array<{ siteId: string; reason: string; siteName?: string }>;
  createdItems?: Array<{ invoiceId?: string; siteId: string }>;
};

type RevenueGroup = { groupKey: string; groupLabel: string; grossAmount: string };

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

describe("Task 23 defect reproduction (QA reviewer steps)", () => {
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
          email: "admin-t23@test.local",
          name: "Admin T23",
          role: Role.ADMIN,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: officeId,
          email: "office-t23@test.local",
          name: "Office T23",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: fieldId,
          email: "field-t23@test.local",
          name: "Field T23",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: adminId });
    adminCookies = await login("admin-t23@test.local");
    officeCookies = await login("office-t23@test.local");
  });

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------

  const line = (net = "100.00"): Line => ({
    description: "Услуга",
    quantity: "1.000",
    unitPrice: net,
    vatRate: "20",
  });

  async function createDraft(
    lines: Line[],
    extra: { siteId?: string; clientId?: string } = {},
  ): Promise<InvoiceJson> {
    const res = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: hdr(officeCookies),
      payload: { clientId: extra.clientId ?? clientId, lines, ...(extra.siteId ? { siteId: extra.siteId } : {}) },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as InvoiceJson;
  }

  function issue(id: string) {
    return ctx.inject({
      method: "POST",
      url: `/api/invoices/${id}/issue`,
      headers: hdr(officeCookies),
      payload: {},
    });
  }

  async function createIssued(
    lines: Line[],
    extra: { siteId?: string; clientId?: string } = {},
  ): Promise<InvoiceJson> {
    const draft = await createDraft(lines, extra);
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

  function batch(month: string, extra: Record<string, unknown> = {}) {
    return ctx.inject({
      method: "POST",
      url: "/api/invoices/batch",
      headers: hdr(officeCookies),
      payload: { month, dryRun: false, ...extra },
    });
  }

  async function addSubscription(
    forSiteId: string,
    frequency: SubscriptionFrequency,
    startDate: string,
  ) {
    await ctx.db.prisma.subscription.create({
      data: {
        id: createId(),
        siteId: forSiteId,
        services: [ServiceType.INSECT_CONTROL],
        frequency,
        rate: "90.00",
        rateIncludesVat: false,
        startDate: new Date(`${startDate}T00:00:00.000Z`),
        endDate: null,
      },
    });
  }

  async function addVisit(forSiteId: string, date: string, status: VisitStatus = VisitStatus.ACTIVE) {
    const id = createId();
    await ctx.db.prisma.visit.create({
      data: {
        id,
        siteId: forSiteId,
        visitDate: new Date(`${date}T00:00:00.000Z`),
        treatmentType: ServiceType.INSECT_CONTROL,
        chargedAmount: "50.00",
        rateIncludesVat: true,
        status,
        ...(status === VisitStatus.CANCELLED
          ? { cancelledAt: new Date(), cancelledById: officeId, cancelReason: "Отказан от клиента" }
          : {}),
        createdById: fieldId,
        clientMutationId: createId(),
        employees: {
          create: { id: createId(), userId: fieldId, roleOnVisit: "LEAD" },
        },
      },
    });
    return id;
  }

  // -------------------------------------------------------------------------
  // D3 — due-month filter
  // -------------------------------------------------------------------------

  describe("D3 — batch only bills due months", () => {
    it("quarterly sub started 2026-07-01: 2026-11 → skipped NOT_DUE; 2026-10 → created", async () => {
      await addSubscription(siteId, SubscriptionFrequency.QUARTERLY, "2026-07-01");

      const notDue = await batch("2026-11");
      expect(notDue.statusCode).toBe(201);
      const notDueBody = notDue.json() as BatchJson;
      expect(notDueBody.created).toBe(0);
      expect(notDueBody.skipped).toBe(1);
      expect(notDueBody.createdIds ?? []).toEqual([]);
      expect(notDueBody.dueSkipped).toHaveLength(1);
      expect(notDueBody.dueSkipped![0]).toMatchObject({
        siteId,
        reason: BatchDueSkipReason.NOT_DUE,
        siteName: "Обект А",
      });
      expect(
        await ctx.db.prisma.invoice.count({ where: { siteId, billingMonth: isoDateToDate("2026-11-01") } }),
      ).toBe(0);

      const due = await batch("2026-10");
      expect(due.statusCode).toBe(201);
      const dueBody = due.json() as BatchJson;
      expect(dueBody.created).toBe(1);
      expect(dueBody.dueSkipped ?? []).toEqual([]);
      expect(dueBody.createdIds).toHaveLength(1);
      expect(dueBody.createdItems![0]!.siteId).toBe(siteId);
      const draft = await getInvoice(dueBody.createdIds![0]!);
      expect(draft.status).toBe("DRAFT");
      expect(draft.grossAmount).toBe("108.00");

      // Other quarter members (07, 10, 01…) are due; 08/09/12 are not.
      const aug = (await batch("2026-08", { dryRun: true })).json() as BatchJson;
      expect(aug.created).toBe(0);
      expect(aug.dueSkipped![0]!.reason).toBe(BatchDueSkipReason.NOT_DUE);
      const jul = (await batch("2026-07", { dryRun: true })).json() as BatchJson;
      expect(jul.created).toBe(1);

      dumps.d3 = { notDue: notDueBody, due: dueBody };
    });

    it("dryRun of a non-due month reports the same NOT_DUE skip and creates nothing", async () => {
      await addSubscription(siteId, SubscriptionFrequency.QUARTERLY, "2026-07-01");
      const res = await batch("2026-11", { dryRun: true });
      expect(res.statusCode).toBe(201);
      const body = res.json() as BatchJson;
      expect(body).toMatchObject({ created: 0, skipped: 1 });
      expect(body.dueSkipped![0]).toMatchObject({ siteId, reason: "NOT_DUE" });
      expect(await ctx.db.prisma.invoice.count()).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // D4 — subscription invoice vs visits
  // -------------------------------------------------------------------------

  describe("D4 — batch links month visits without billing them", () => {
    it("creates a DRAFT, links the month's visits via invoice_visit, adds no visit lines, skips visits already on an ISSUED invoice", async () => {
      await addSubscription(siteId, SubscriptionFrequency.QUARTERLY, "2026-07-01");
      const free1 = await addVisit(siteId, "2026-10-05");
      const free2 = await addVisit(siteId, "2026-10-12");
      const free3 = await addVisit(siteId, "2026-10-20");
      // Out of month / not ACTIVE → never linked.
      const septVisit = await addVisit(siteId, "2026-09-30");
      const novVisit = await addVisit(siteId, "2026-11-01");
      const cancelled = await addVisit(siteId, "2026-10-15", VisitStatus.CANCELLED);
      // Already billed on an ISSUED invoice (different billing month → no batch collision).
      const billedVisit = await addVisit(siteId, "2026-10-25");
      const issuedId = createId();
      await ctx.db.prisma.invoice.create({
        data: {
          id: issuedId,
          number: "0000000042",
          status: "ISSUED",
          documentType: "INVOICE",
          clientId,
          issuedAt: new Date("2026-10-26T10:00:00.000Z"),
          issuedById: officeId,
          billingMonth: isoDateToDate("2026-09-01"),
          dueDate: isoDateToDate("2026-11-25"),
          clientLegalName: "Дефект Клиент",
          clientEik: "175074752",
          clientVatNumber: "BG175074752",
          clientRegisteredAddress: "София",
          clientLegalRepresentative: "Иван",
          netAmount: "100.00",
          vatAmount: "20.00",
          grossAmount: "120.00",
          createdById: officeId,
        },
      });
      await ctx.db.prisma.invoiceVisit.create({
        data: { id: createId(), invoiceId: issuedId, visitId: billedVisit },
      });

      const res = await batch("2026-10");
      expect(res.statusCode).toBe(201);
      const body = res.json() as BatchJson;
      expect(body.created).toBe(1);
      const draftId = body.createdIds![0]!;

      const draft = await getInvoice(draftId);
      expect(draft.status).toBe("DRAFT");
      expect(draft.number).toBeNull();
      // Visits are NOT billable lines: exactly the one subscription line.
      expect(draft.lines).toHaveLength(1);
      expect(draft.lines[0]!.description).toMatch(/^Абонамент 2026-10/);
      expect(draft.lines[0]!.lineTotal).toBe("90.00");
      expect(draft.grossAmount).toBe("108.00"); // 90 + 18 VAT, no +50.00 per visit

      const links = await ctx.db.prisma.invoiceVisit.findMany({ where: { invoiceId: draftId } });
      expect(links.map((l) => l.visitId).sort()).toEqual([free1, free2, free3].sort());
      for (const excluded of [septVisit, novVisit, cancelled, billedVisit]) {
        expect(links.some((l) => l.visitId === excluded)).toBe(false);
      }
      // The already-billed visit stays attached to its ISSUED invoice only.
      const billedLinks = await ctx.db.prisma.invoiceVisit.findMany({
        where: { visitId: billedVisit },
      });
      expect(billedLinks).toHaveLength(1);
      expect(billedLinks[0]!.invoiceId).toBe(issuedId);
      expect(await ctx.db.prisma.invoiceLine.count({ where: { invoiceId: draftId } })).toBe(1);

      dumps.d4 = { draft, linkedVisitIds: links.map((l) => l.visitId), billedVisitStaysOn: issuedId };
    });
  });

  // -------------------------------------------------------------------------
  // D7 — debit note is its own outstanding item
  // -------------------------------------------------------------------------

  describe("D7 — debit note is a separate outstanding row", () => {
    it("6.00 debit note → own row in outstanding report; client outstanding includes it once", async () => {
      const inv = await createIssued([line("120.00")]); // gross 144.00
      expect(inv.grossAmount).toBe("144.00");

      const debit = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${inv.id}/debit-note`,
        headers: hdr(officeCookies),
        payload: {
          referencesInvoiceId: inv.id,
          reason: "доплащане",
          lines: [{ description: "Доплащане", quantity: "1.000", unitPrice: "5.00", vatRate: "20" }],
        },
      });
      expect(debit.statusCode).toBe(201);
      const debitJson = debit.json() as InvoiceJson;
      expect(debitJson.grossAmount).toBe("6.00");

      const outstanding = await ctx.inject({
        method: "GET",
        url: "/api/invoices/outstanding?pageSize=100",
        headers: hdr(officeCookies),
      });
      expect(outstanding.statusCode).toBe(200);
      const rows = (outstanding.json() as { items: OutstandingRow[] }).items;
      const invoiceRow = rows.find((r) => r.invoiceId === inv.id)!;
      const debitRow = rows.find((r) => r.invoiceId === debitJson.id)!;
      // Separate rows; the invoice row does NOT fold the debit note in (no double count).
      expect(invoiceRow).toMatchObject({ documentType: "INVOICE", outstanding: "144.00" });
      expect(debitRow).toMatchObject({
        documentType: "DEBIT_NOTE",
        outstanding: "6.00",
        grossAmount: "6.00",
        referencesInvoiceId: inv.id,
      });
      expect(rows.filter((r) => r.clientId === clientId)).toHaveLength(2);

      const sumRows = (list: OutstandingRow[]) =>
        list
          .filter((r) => r.clientId === clientId)
          .reduce((acc, r) => acc + Math.round(Number(r.outstanding) * 100), 0);
      const clientTotal = clientOutstanding({
        invoices: [{ gross: "144.00", paymentsTotal: "0.00", creditNotesTotal: "0.00" }],
        debitNotes: [{ gross: "6.00" }],
      });
      expect(clientTotal).toBe("150.00");
      expect(sumRows(rows)).toBe(15000);

      // Partial payment on the invoice only reduces the invoice row; debit stays 6.00.
      const pay = await ctx.inject({
        method: "POST",
        url: `/api/invoices/${inv.id}/payments`,
        headers: hdr(officeCookies),
        payload: { amount: "44.00", method: "BANK_TRANSFER", paidAt: todayInSofia(new Date()) },
      });
      expect(pay.statusCode).toBe(201);
      const after = (
        (
          await ctx.inject({
            method: "GET",
            url: "/api/invoices/outstanding?pageSize=100",
            headers: hdr(officeCookies),
          })
        ).json() as { items: OutstandingRow[] }
      ).items;
      expect(after.find((r) => r.invoiceId === inv.id)!.outstanding).toBe("100.00");
      expect(after.find((r) => r.invoiceId === debitJson.id)!.outstanding).toBe("6.00");
      expect(
        clientOutstanding({
          invoices: [{ gross: "144.00", paymentsTotal: "44.00", creditNotesTotal: "0.00" }],
          debitNotes: [{ gross: "6.00" }],
        }),
      ).toBe("106.00");
      expect(sumRows(after)).toBe(10600);

      // Report endpoint agrees with the list.
      const report = await ctx.inject({
        method: "GET",
        url: "/api/reports/OUTSTANDING?pageSize=100",
        headers: hdr(officeCookies),
      });
      expect(report.statusCode).toBe(200);
      const reportRows = (report.json() as { items: Array<{ invoiceId: string; outstanding: string }> })
        .items;
      expect(reportRows.find((r) => r.invoiceId === debitJson.id)?.outstanding).toBe("6.00");
      expect(reportRows.find((r) => r.invoiceId === inv.id)?.outstanding).toBe("100.00");

      dumps.d7 = { invoiceRow: after.find((r) => r.invoiceId === inv.id), debitRow };
    });
  });

  // -------------------------------------------------------------------------
  // D9 — issue requires client data
  // -------------------------------------------------------------------------

  describe("D9 — issue blocked until the client has issue data", () => {
    it("client without address/MOL → 422 CLIENT_ISSUE_DATA_INCOMPLETE with details.missing; after fill the issue succeeds", async () => {
      const incompleteId = createId();
      await ctx.db.prisma.client.create({
        data: {
          id: incompleteId,
          kind: ClientKind.COMPANY,
          name: "Непълен Клиент",
          nameNormalized: "nepalen klient",
          eik: "131134023",
          registeredAddress: null,
          legalRepresentative: null,
          isActive: true,
        },
      });
      const draft = await createDraft([line()], { clientId: incompleteId });

      const blocked = await issue(draft.id);
      expect(blocked.statusCode).toBe(422);
      expect(blocked.json().code).toBe(ErrorCode.CLIENT_ISSUE_DATA_INCOMPLETE);
      expect(blocked.json().details?.missing).toEqual(["registered_address", "mol"]);
      // Rolled back: still a numberless draft.
      const stillDraft = await getInvoice(draft.id);
      expect(stillDraft.status).toBe("DRAFT");
      expect(stillDraft.number).toBeNull();

      // Fill the address only → MOL remains missing.
      const patchAddress = await ctx.inject({
        method: "PATCH",
        url: `/api/clients/${incompleteId}`,
        headers: hdr(officeCookies),
        payload: { registeredAddress: "гр. Варна, ул. Тест 5" },
      });
      expect(patchAddress.statusCode).toBe(200);
      const stillBlocked = await issue(draft.id);
      expect(stillBlocked.statusCode).toBe(422);
      expect(stillBlocked.json().code).toBe(ErrorCode.CLIENT_ISSUE_DATA_INCOMPLETE);
      expect(stillBlocked.json().details?.missing).toEqual(["mol"]);

      const patchMol = await ctx.inject({
        method: "PATCH",
        url: `/api/clients/${incompleteId}`,
        headers: hdr(officeCookies),
        payload: { legalRepresentative: "Петър Петров" },
      });
      expect(patchMol.statusCode).toBe(200);

      const ok = await issue(draft.id);
      expect(ok.statusCode).toBe(200);
      const issued = ok.json() as InvoiceJson;
      expect(issued.status).toBe("ISSUED");
      // Failed attempts did not burn invoice numbers.
      expect(issued.number).toBe("0000000001");

      dumps.d9 = {
        blocked: { status: blocked.statusCode, body: blocked.json() },
        stillBlocked: { status: stillBlocked.statusCode, body: stillBlocked.json() },
        issuedNumber: issued.number,
      };
    });
  });

  // -------------------------------------------------------------------------
  // D24 — agreement service type
  // -------------------------------------------------------------------------

  describe("D24 — agreement service_type is SMS / FOOD_SAMPLING / OTHER", () => {
    function createAgreement(serviceType: string) {
      return ctx.inject({
        method: "POST",
        url: "/api/agreements",
        headers: hdr(officeCookies),
        payload: {
          clientId,
          siteId,
          serviceType,
          signedAt: "2026-01-01",
          expiresAt: "2028-01-01",
          contractValue: "600.00",
        },
      });
    }

    it("creates SMS + FOOD_SAMPLING agreements, list filter works, legacy ServiceType values are rejected", async () => {
      const sms = await createAgreement(AgreementServiceType.SMS);
      expect(sms.statusCode).toBe(201);
      expect(sms.json().serviceType).toBe("SMS");
      const food = await createAgreement(AgreementServiceType.FOOD_SAMPLING);
      expect(food.statusCode).toBe(201);
      expect(food.json().serviceType).toBe("FOOD_SAMPLING");

      const list = async (query: string) => {
        const res = await ctx.inject({
          method: "GET",
          url: `/api/agreements?${query}`,
          headers: hdr(officeCookies),
        });
        expect(res.statusCode).toBe(200);
        return res.json() as { items: Array<{ id: string; serviceType: string }>; total: number };
      };

      const all = await list("pageSize=50");
      expect(all.total).toBe(2);
      const onlySms = await list("serviceType=SMS&pageSize=50");
      expect(onlySms.total).toBe(1);
      expect(onlySms.items.map((i) => i.serviceType)).toEqual(["SMS"]);
      expect(onlySms.items[0]!.id).toBe(sms.json().id);
      const onlyFood = await list("serviceType=FOOD_SAMPLING&pageSize=50");
      expect(onlyFood.total).toBe(1);
      expect(onlyFood.items.map((i) => i.serviceType)).toEqual(["FOOD_SAMPLING"]);
      expect(onlyFood.items[0]!.id).toBe(food.json().id);
      expect((await list("serviceType=OTHER&pageSize=50")).total).toBe(0);

      // The database stores the new enum.
      const stored = await ctx.db.prisma.$queryRaw<Array<{ service_type: string }>>`
        SELECT service_type::text AS service_type FROM agreements ORDER BY service_type
      `;
      expect(stored.map((r) => r.service_type)).toEqual(["FOOD_SAMPLING", "SMS"]);

      // Old vocabulary (insect/rodent/disinfection) is no longer valid for agreements.
      for (const legacy of ["INSECT_CONTROL", "RODENT_CONTROL", "DISINFECTION"]) {
        const bad = await createAgreement(legacy);
        expect(bad.statusCode).toBe(400);
        expect(bad.json().code).toBe(ErrorCode.VALIDATION_FAILED);
        const badFilter = await ctx.inject({
          method: "GET",
          url: `/api/agreements?serviceType=${legacy}`,
          headers: hdr(officeCookies),
        });
        expect(badFilter.statusCode).toBe(400);
      }

      dumps.d24 = { smsOnly: onlySms.items, foodOnly: onlyFood.items, stored };
    });
  });

  // -------------------------------------------------------------------------
  // D29 — revenue by site / area uses the invoice snapshot
  // -------------------------------------------------------------------------

  describe("D29 — revenue groups by invoices.site_id / area_id snapshot", () => {
    async function groups(groupBy: string): Promise<RevenueGroup[]> {
      const res = await ctx.inject({
        method: "GET",
        url: `/api/reports/REVENUE?groupBy=${groupBy}&pageSize=100`,
        headers: hdr(officeCookies),
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { items: RevenueGroup[] }).items;
    }

    it("groups by site and by area; invoices with NULL site_id fall into the «—» group; area snapshot survives a site move", async () => {
      const areaB = createId();
      await ctx.db.prisma.area.create({ data: { id: areaB, name: "Изток", isActive: true } });
      const siteB = createId();
      await ctx.db.prisma.site.create({
        data: {
          id: siteB,
          clientId,
          areaId: areaB,
          siteTypeId,
          name: "Обект Б",
          address: "ул. Б 2",
          status: SiteStatus.ACTIVE,
        },
      });

      await createIssued([line("100.00")], { siteId }); // gross 120 · Обект А · Център
      await createIssued([line("60.00")], { siteId: siteB }); // gross 72 · Обект Б · Изток
      await createIssued([line("40.00")]); // gross 48 · no site

      const bySite = await groups("SITE");
      const siteMap = new Map(bySite.map((g) => [g.groupLabel, g.grossAmount]));
      expect(siteMap.get("Обект А")).toBe("120.00");
      expect(siteMap.get("Обект Б")).toBe("72.00");
      expect(siteMap.get("—")).toBe("48.00");
      expect(bySite).toHaveLength(3);

      const byArea = await groups("AREA");
      const areaMap = new Map(byArea.map((g) => [g.groupLabel, g.grossAmount]));
      expect(areaMap.get("Център")).toBe("120.00");
      expect(areaMap.get("Изток")).toBe("72.00");
      expect(areaMap.get("—")).toBe("48.00");
      expect(byArea).toHaveLength(3);

      // Snapshot: moving the site to another area later does not rewrite history.
      await ctx.db.prisma.site.update({ where: { id: siteId }, data: { areaId: areaB } });
      const byAreaAfterMove = await groups("AREA");
      const movedMap = new Map(byAreaAfterMove.map((g) => [g.groupLabel, g.grossAmount]));
      expect(movedMap.get("Център")).toBe("120.00");
      expect(movedMap.get("Изток")).toBe("72.00");
      expect(movedMap.get("—")).toBe("48.00");

      // Area filter uses the snapshot too.
      const filtered = await ctx.inject({
        method: "GET",
        url: `/api/reports/REVENUE?areaId=${areaId}&pageSize=100`,
        headers: hdr(officeCookies),
      });
      expect(filtered.statusCode).toBe(200);
      expect((filtered.json() as { totals: { grossAmount: string } }).totals.grossAmount).toBe("120.00");

      dumps.d29 = { bySite, byArea, byAreaAfterMove };
    });
  });

  // -------------------------------------------------------------------------
  // Manual invoice: site_id / area_id
  // -------------------------------------------------------------------------

  describe("manual invoice site snapshot", () => {
    it("with siteId → site_id and area_id set; without → both NULL; foreign-client site rejected", async () => {
      const withSite = await createDraft([line()], { siteId });
      expect(withSite.siteId).toBe(siteId);
      const rowWith = await ctx.db.prisma.invoice.findUniqueOrThrow({ where: { id: withSite.id } });
      expect(rowWith.siteId).toBe(siteId);
      expect(rowWith.areaId).toBe(areaId);

      const without = await createDraft([line()]);
      expect(without.siteId).toBeNull();
      const rowWithout = await ctx.db.prisma.invoice.findUniqueOrThrow({ where: { id: without.id } });
      expect(rowWithout.siteId).toBeNull();
      expect(rowWithout.areaId).toBeNull();

      // Issuing keeps the snapshot.
      expect((await issue(withSite.id)).statusCode).toBe(200);
      const issuedRow = await ctx.db.prisma.invoice.findUniqueOrThrow({ where: { id: withSite.id } });
      expect(issuedRow.siteId).toBe(siteId);
      expect(issuedRow.areaId).toBe(areaId);

      // A site that belongs to another client cannot be attached.
      const otherClient = createId();
      await ctx.db.prisma.client.create({
        data: {
          id: otherClient,
          kind: ClientKind.COMPANY,
          name: "Друг клиент",
          nameNormalized: "drug klient",
          eik: "131134023",
          registeredAddress: "Пловдив",
          legalRepresentative: "Георги",
          isActive: true,
        },
      });
      const foreign = await ctx.inject({
        method: "POST",
        url: "/api/invoices",
        headers: hdr(officeCookies),
        payload: { clientId: otherClient, siteId, lines: [line()] },
      });
      expect(foreign.statusCode).toBe(404);

      dumps.manualSite = {
        withSite: { siteId: rowWith.siteId, areaId: rowWith.areaId },
        without: { siteId: rowWithout.siteId, areaId: rowWithout.areaId },
      };
    });
  });

  // -------------------------------------------------------------------------
  // D26 — notification sweep (manual trigger + preview)
  // -------------------------------------------------------------------------

  describe("D26 — notification sweep", () => {
    const AS_OF = "2026-06-15";

    async function seedExpiryFixtures() {
      const employeeId = createId();
      await ctx.db.prisma.clientEmployee.create({
        data: {
          id: employeeId,
          clientId,
          siteId,
          fullName: "Служител",
          jobTitle: "Готвач",
          createdById: officeId,
        },
      });
      // EXACT thresholds (EXPIRY_THRESHOLD_DAYS = 30/14/7), never "6 days".
      expect([...EXPIRY_THRESHOLD_DAYS].sort((a, b) => a - b)).toEqual([7, 14, 30]);
      await ctx.db.prisma.healthCertificate.create({
        data: {
          id: createId(),
          clientEmployeeId: employeeId,
          lastCertifiedAt: isoDateToDate(plusDays(AS_OF, 7 - 365)),
          nextRenewalAt: isoDateToDate(plusDays(AS_OF, 7)),
          createdById: officeId,
        },
      });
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
          createdById: officeId,
        },
      });
      await ctx.db.prisma.foodSamplingSchedule.create({
        data: {
          id: createId(),
          siteId,
          serviceType: ServiceType.DISINFECTION,
          cadenceMonths: 3,
          nextDueAt: isoDateToDate(AS_OF),
          active: true,
          createdById: officeId,
        },
      });
      await ctx.db.prisma.invoice.create({
        data: {
          id: createId(),
          number: "0000000077",
          status: "ISSUED",
          documentType: "INVOICE",
          clientId,
          issuedAt: new Date("2026-05-01T08:00:00.000Z"),
          issuedById: officeId,
          billingMonth: isoDateToDate("2026-05-01"),
          dueDate: isoDateToDate("2026-06-01"),
          clientLegalName: "Дефект Клиент",
          clientEik: "175074752",
          clientVatNumber: "BG175074752",
          clientRegisteredAddress: "София",
          clientLegalRepresentative: "Иван",
          grossAmount: "120.00",
          netAmount: "100.00",
          vatAmount: "20.00",
          createdById: officeId,
        },
      });
    }

    it("dryRun preview counts candidates at exact thresholds without inserting; ADMIN trigger creates rows once; OFFICE is forbidden", async () => {
      await seedExpiryFixtures();

      const preview = await ctx.app.get(NotificationSweepService).preview(AS_OF);
      expect(preview).toMatchObject({ asOf: AS_OF, dryRun: true });
      expect(preview.candidates).toEqual({
        [NotificationKind.CERTIFICATE_EXPIRING]: 1,
        [NotificationKind.AGREEMENT_EXPIRING]: 1,
        [NotificationKind.FOOD_SCHEDULE_DUE]: 1,
        [NotificationKind.INVOICE_OVERDUE]: 1,
      });
      expect(await ctx.db.prisma.notification.count()).toBe(0);

      const forbidden = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}`,
        headers: hdr(officeCookies),
      });
      expect(forbidden.statusCode).toBe(403);
      expect(await ctx.db.prisma.notification.count()).toBe(0);

      const run = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}`,
        headers: hdr(adminCookies),
      });
      expect(run.statusCode).toBe(200);
      const result = run.json() as {
        created: number;
        emails: number;
        byKind: Record<string, number>;
      };
      // Rules: cert/agreement/overdue → office + admin (2 rows); food → office (+ visit lead).
      expect(result.byKind[NotificationKind.CERTIFICATE_EXPIRING]).toBe(2);
      expect(result.byKind[NotificationKind.AGREEMENT_EXPIRING]).toBe(2);
      expect(result.byKind[NotificationKind.INVOICE_OVERDUE]).toBe(2);
      expect(result.byKind[NotificationKind.FOOD_SCHEDULE_DUE]).toBeGreaterThanOrEqual(1);
      expect(result.created).toBe(await ctx.db.prisma.notification.count());
      const certRows = await ctx.db.prisma.notification.findMany({
        where: { kind: NotificationKind.CERTIFICATE_EXPIRING },
      });
      expect(certRows.every((r) => r.thresholdDay === 7)).toBe(true);

      const again = await ctx.inject({
        method: "POST",
        url: `/api/notifications/sweep?asOf=${AS_OF}`,
        headers: hdr(adminCookies),
      });
      expect(again.statusCode).toBe(200);
      expect(again.json().created).toBe(0);

      dumps.d26 = { preview, result };
    });
  });
});
