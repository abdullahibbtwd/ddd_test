/**
 * Task 25 — FIELD invoice issuance, service-report email, visit GET flags.
 */
import {
  ClientKind,
  createId,
  EmployeeRoleOnVisit,
  ErrorCode,
  QUEUE_NAMES,
  Role,
  ServiceType,
  VisitStatus,
} from "@ddcrm/shared";
import { getQueueToken } from "@nestjs/bullmq";
import { NestFactory } from "@nestjs/core";
import type { INestApplicationContext } from "@nestjs/common";
import { Queue, QueueEvents } from "bullmq";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { redisConnectionFromUrl } from "../src/queue/redis-connection";
import { WorkerModule } from "../src/worker.module";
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

type MailpitMessageSummary = {
  ID: string;
  Subject: string;
  To: Array<{ Address: string }>;
};

type MailpitMessage = {
  ID: string;
  Subject: string;
  Attachments: Array<{ FileName: string; ContentType: string }>;
};

async function waitForMailpitMessage(
  predicate: (message: MailpitMessageSummary) => boolean,
  timeoutMs = 25_000,
): Promise<MailpitMessage> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const list = await fetch("http://localhost:8025/api/v1/messages");
    if (list.ok) {
      const body = (await list.json()) as { messages: MailpitMessageSummary[] };
      const match = body.messages.find(predicate);
      if (match) {
        const detail = await fetch(`http://localhost:8025/api/v1/message/${match.ID}`);
        if (detail.ok) return (await detail.json()) as MailpitMessage;
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Timed out waiting for Mailpit message");
}

describe("Task 25 feature gaps", () => {
  const prefix = `test-t25-${createId()}`;
  let ctx: AuthTestContext;
  let workerContext: INestApplicationContext;
  let queueEvents: QueueEvents;
  let serviceReportQueue: Queue;

  let areaA: string;
  let areaC: string;
  let siteTypeId: string;
  let fieldId: string;
  let field2Id: string;
  let officeId: string;
  let fieldCookies: Record<string, string>;
  let field2Cookies: Record<string, string>;
  let officeCookies: Record<string, string>;

  beforeAll(async () => {
    loadEnvFiles();
    process.env.NODE_ENV = "test";
    process.env.BULLMQ_PREFIX = prefix;
    process.env.SMTP_HOST = "localhost";
    process.env.SMTP_PORT = "1025";
    process.env.SMTP_SECURE = "false";
    const env = parseEnv({ ...process.env, NODE_ENV: "test", BULLMQ_PREFIX: prefix });

    ctx = await startAuthTestApp();
    serviceReportQueue = ctx.app.get<Queue>(
      getQueueToken(QUEUE_NAMES.SERVICE_REPORT_EMAIL),
    );

    workerContext = await NestFactory.createApplicationContext(WorkerModule, {
      logger: false,
    });
    workerContext.enableShutdownHooks();

    queueEvents = new QueueEvents(QUEUE_NAMES.SERVICE_REPORT_EMAIL, {
      connection: redisConnectionFromUrl(env.REDIS_URL),
      prefix,
    });
    await queueEvents.waitUntilReady();
  }, 180_000);

  afterAll(async () => {
    await queueEvents?.close().catch(() => undefined);
    await workerContext?.close().catch(() => undefined);
    await serviceReportQueue?.obliterate({ force: true }).catch(() => undefined);
    await serviceReportQueue?.close().catch(() => undefined);
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();
    await serviceReportQueue.obliterate({ force: true }).catch(() => undefined);

    areaA = createId();
    areaC = createId();
    siteTypeId = createId();
    fieldId = createId();
    field2Id = createId();
    officeId = createId();

    await ctx.db.prisma.area.createMany({
      data: [
        { id: areaA, name: "A", isActive: true },
        { id: areaC, name: "C", isActive: true },
      ],
    });
    await ctx.db.prisma.siteType.create({
      data: { id: siteTypeId, name: "Офис", isActive: true },
    });

    const hash = await hashPassword(password);
    const now = new Date();
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: fieldId,
          email: "field-t25@test.local",
          name: "Field T25",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: now,
          isActive: true,
        },
        {
          id: field2Id,
          email: "field2-t25@test.local",
          name: "Field2 T25",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: now,
          isActive: true,
        },
        {
          id: officeId,
          email: "office-t25@test.local",
          name: "Office T25",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: now,
          isActive: true,
        },
      ],
    });
    await ctx.db.prisma.userArea.createMany({
      data: [
        { id: createId(), userId: fieldId, areaId: areaA },
        { id: createId(), userId: field2Id, areaId: areaC },
      ],
    });

    await configureCompanyProfile(ctx.db.prisma, { updatedById: officeId });

    async function login(email: string) {
      const res = await ctx.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email, password },
      });
      expect(res.statusCode).toBe(200);
      return parseCookies(getSetCookie(res));
    }

    fieldCookies = await login("field-t25@test.local");
    field2Cookies = await login("field2-t25@test.local");
    officeCookies = await login("office-t25@test.local");
  }, 60_000);

  async function seedClientSite(opts: {
    areaId: string;
    email: string | null;
    eik: string;
  }) {
    const clientId = createId();
    const siteId = createId();
    const name = `Client ${opts.eik}`;
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name,
        nameNormalized: name.toLowerCase(),
        eik: opts.eik,
        vatNumber: `BG${opts.eik}`,
        registeredAddress: "Адрес 1",
        legalRepresentative: "МОЛ",
        email: opts.email,
      },
    });
    await ctx.db.prisma.site.create({
      data: {
        id: siteId,
        clientId,
        areaId: opts.areaId,
        siteTypeId,
        name: `Site ${opts.eik}`,
        address: "ул. 1",
      },
    });
    return { clientId, siteId };
  }

  async function seedVisit(opts: {
    siteId: string;
    createdById: string;
    /** Defaults to createdById as LEAD. */
    leadUserId?: string;
    amount?: number;
  }) {
    const visitId = createId();
    const leadUserId = opts.leadUserId ?? opts.createdById;
    // eslint-disable-next-line no-restricted-syntax -- visit+employee same tx for DB constraint
    await ctx.db.prisma.$transaction(async (tx) => {
      await tx.visit.create({
        data: {
          id: visitId,
          siteId: opts.siteId,
          visitDate: new Date("2026-11-15T00:00:00.000Z"),
          treatmentType: ServiceType.INSECT_CONTROL,
          chargedAmount: opts.amount ?? 100,
          rateIncludesVat: false,
          status: VisitStatus.ACTIVE,
          createdById: opts.createdById,
          clientMutationId: createId(),
        },
      });
      await tx.visitEmployee.create({
        data: {
          id: createId(),
          visitId,
          userId: leadUserId,
          roleOnVisit: EmployeeRoleOnVisit.LEAD,
        },
      });
    });
    return visitId;
  }

  it("FIELD can issue for own visit; GET shows invoice.number and canIssueInvoice=false", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "204506043",
    });
    const visitId = await seedVisit({ siteId, createdById: fieldId, amount: 100 });

    const issued = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(issued.statusCode).toBe(201);
    const body = issued.json();
    expect(body.number).toMatch(/^\d{10}$/);
    expect(body.invoiceId).toBeTruthy();
    expect(body.pdfUrl).toBe(`/api/invoices/${body.invoiceId}/pdf`);

    const inv = await ctx.db.prisma.invoice.findUniqueOrThrow({
      where: { id: body.invoiceId },
      include: { visits: true, lines: true },
    });
    expect(inv.createdById).toBe(fieldId);
    expect(inv.siteId).toBe(siteId);
    expect(inv.visits[0]?.visitId).toBe(visitId);
    expect(Number(inv.lines[0]?.unitPrice)).toBe(100);

    const get = await ctx.inject({
      method: "GET",
      url: `/api/visits/${visitId}`,
      headers: { cookie: cookieHeader(fieldCookies) },
    });
    expect(get.statusCode).toBe(200);
    const visit = get.json();
    expect(visit.invoice?.number).toBe(body.number);
    expect(visit.canIssueInvoice).toBe(false);
  });

  it("FIELD cannot issue for another user's visit — 403 VISIT_NOT_OWNED", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "121449396",
    });
    // Office-created with OFFICE as LEAD — FIELD is neither creator nor lead.
    const visitId = await seedVisit({ siteId, createdById: officeId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe(ErrorCode.VISIT_NOT_OWNED);
  });

  it("FIELD can issue for office-created visit when FIELD is LEAD", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "419150078",
    });
    const visitId = await seedVisit({
      siteId,
      createdById: officeId,
      leadUserId: fieldId,
      amount: 90,
    });

    const getBefore = await ctx.inject({
      method: "GET",
      url: `/api/visits/${visitId}`,
      headers: { cookie: cookieHeader(fieldCookies) },
    });
    expect(getBefore.statusCode).toBe(200);
    expect(getBefore.json().canIssueInvoice).toBe(true);

    const issued = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(issued.statusCode).toBe(201);
    expect(issued.json().number).toMatch(/^\d{10}$/);
    expect(issued.json().invoiceId).toBeTruthy();
  });

  it("FIELD cannot issue for out-of-area site — 404", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaC,
      email: "a@b.com",
      eik: "130382392",
    });
    const visitId = await seedVisit({ siteId, createdById: fieldId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe(ErrorCode.NOT_FOUND);
  });

  it("FIELD cannot issue twice — 409 VISIT_ALREADY_INVOICED", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "175074752",
    });
    const visitId = await seedVisit({ siteId, createdById: fieldId });

    const first = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(first.statusCode).toBe(201);

    const second = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: {},
    });
    expect(second.statusCode).toBe(409);
    expect(second.json().code).toBe(ErrorCode.VISIT_ALREADY_INVOICED);
  });

  it("FIELD cannot create a manual invoice — 403 FIELD_INVOICE_FORBIDDEN", async () => {
    const { clientId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "831141321",
    });
    const res = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: { cookie: cookieHeader(fieldCookies) },
      payload: { clientId, lines: [] },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe(ErrorCode.FIELD_INVOICE_FORBIDDEN);
  });

  it("ADMIN/OFFICE can still issue for any visit", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "000010015",
    });
    const visitId = await seedVisit({ siteId, createdById: fieldId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/issue-invoice`,
      headers: { cookie: cookieHeader(officeCookies) },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().number).toBeTruthy();
  });

  it("email service report enqueues job and worker delivers via Mailpit", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "report-t25@example.com",
      eik: "123456782",
    });
    const visitId = await seedVisit({ siteId, createdById: officeId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/service-report/email`,
      headers: { cookie: cookieHeader(officeCookies) },
      payload: {},
    });
    expect(res.statusCode, JSON.stringify(res.json())).toBe(202);
    expect(res.json().jobId).toBe(`service_report_email_${visitId}_1`);

    const event = await ctx.db.prisma.emailEvent.findUnique({
      where: { jobId: res.json().jobId },
    });
    expect(event?.kind).toBe("SERVICE_REPORT");
    expect(event?.visitId).toBe(visitId);
    expect(event?.toAddress).toBe("report-t25@example.com");

    const job = await serviceReportQueue.getJob(res.json().jobId);
    expect(job).toBeTruthy();
    await job!.waitUntilFinished(queueEvents, 60_000);

    const mail = await waitForMailpitMessage(
      (m) => m.Subject.includes("Сервизен доклад") &&
        m.To.some((t) => t.Address === "report-t25@example.com"),
    );
    expect(mail.Attachments.some((a) => a.FileName.startsWith("service-report-"))).toBe(
      true,
    );
  }, 90_000);

  it("email with no client email → 422 NO_RECIPIENT_EMAIL", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: null,
      eik: "103599902",
    });
    const visitId = await seedVisit({ siteId, createdById: officeId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/service-report/email`,
      headers: { cookie: cookieHeader(officeCookies) },
      payload: {},
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe(ErrorCode.NO_RECIPIENT_EMAIL);
  });

  it("email with body.to override uses that address", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "default@example.com",
      eik: "160104571",
    });
    const visitId = await seedVisit({ siteId, createdById: officeId });

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/service-report/email`,
      headers: { cookie: cookieHeader(officeCookies) },
      payload: { to: "override@example.com" },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().overrideUsed).toBe(true);
    const event = await ctx.db.prisma.emailEvent.findUnique({
      where: { jobId: res.json().jobId },
    });
    expect(event?.toAddress).toBe("override@example.com");
  });

  it("email on visit lacking minimum data → 422 SERVICE_REPORT_NOT_READY", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "202031308",
    });
    const visitId = await seedVisit({ siteId, createdById: officeId });
    // Employees cannot be removed under normal triggers — disable briefly.
    // eslint-disable-next-line no-restricted-syntax -- test-only readiness fixture
    await ctx.db.prisma.$executeRawUnsafe(`
      ALTER TABLE visits DISABLE TRIGGER USER;
      ALTER TABLE visit_employees DISABLE TRIGGER USER;
      DELETE FROM visit_employees WHERE visit_id = '${visitId}'::uuid;
      ALTER TABLE visit_employees ENABLE TRIGGER USER;
      ALTER TABLE visits ENABLE TRIGGER USER;
    `);

    const res = await ctx.inject({
      method: "POST",
      url: `/api/visits/${visitId}/service-report/email`,
      headers: { cookie: cookieHeader(officeCookies) },
      payload: {},
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe(ErrorCode.SERVICE_REPORT_NOT_READY);
  });

  it("FIELD2 (other area) cannot see FIELD visit — 404", async () => {
    const { siteId } = await seedClientSite({
      areaId: areaA,
      email: "a@b.com",
      eik: "131147391",
    });
    const visitId = await seedVisit({ siteId, createdById: fieldId });

    const res = await ctx.inject({
      method: "GET",
      url: `/api/visits/${visitId}`,
      headers: { cookie: cookieHeader(field2Cookies) },
    });
    expect(res.statusCode).toBe(404);
  });
});
