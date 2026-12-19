import { createHmac } from "node:crypto";
import { createId, ErrorCode, Role } from "@ddcrm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/auth/password";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";
import { configureCompanyProfile } from "./helpers/company-profile";

/**
 * Task 33: Carbon Fiscal ePOS. The myPOS gateway SDK is mocked — CI never
 * calls myPOS. The webhook and the status poll both record the same CARD row.
 */
const epos = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
}));

vi.mock("mypos-api-gateway", () => ({
  MyPOSGateway: class {
    createClient() {
      return {
        epos: {
          payments: { create: epos.create, get: epos.get },
          terminals: { list: epos.list },
        },
      };
    }
  },
  PRODUCTION_GATEWAY_URL: "https://api-gateway.mypos.com",
  DEMO_GATEWAY_URL: "https://demo-api-gateway.mypos.com",
}));

const password = "correct-horse-battery";
const ORIGIN = { origin: "http://localhost:5173" };
const SECRET = "epos-webhook-secret";
const TID_A = "80026232";
const TID_B = "80029999";

function sign(body: string): string {
  return createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
}

function notifyBody(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

describe("myPOS ePOS terminals and payments (Task 33)", () => {
  let ctx: AuthTestContext;
  let office: Record<string, string>;
  let office2: Record<string, string>;
  let field: Record<string, string>;
  let officeId: string;
  let office2Id: string;
  let fieldId: string;
  let clientId: string;

  beforeAll(async () => {
    process.env.MYPOS_EPOS_PARTNER_ID = "mps-p-10000214";
    process.env.MYPOS_EPOS_APPLICATION_ID = "mps-app-30001202";
    process.env.MYPOS_EPOS_CLIENT_ID = "client_test";
    process.env.MYPOS_EPOS_CLIENT_SECRET = "secret_test";
    process.env.MYPOS_EPOS_MERCHANT_CLIENT_ID = "cli_test";
    process.env.MYPOS_EPOS_MERCHANT_CLIENT_SECRET = "sec_test";
    process.env.MYPOS_EPOS_WEBHOOK_SECRET = SECRET;
    process.env.MYPOS_EPOS_GATEWAY_URL = "https://demo-api-gateway.mypos.com";
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    epos.create.mockImplementation(async (data: { referenceNumber: string }) => ({
      success: true,
      paymentId: `pay_${data.referenceNumber}`,
      status: "InProgress",
      referenceNumber: data.referenceNumber,
    }));
    epos.get.mockImplementation(async (id: string) => ({
      success: true,
      paymentId: id,
      status: "InProgress",
      rrn: "",
    }));
    epos.list.mockResolvedValue({ success: true, terminals: [], pagination: {} });

    await ctx.db.resetDb();
    officeId = createId();
    office2Id = createId();
    fieldId = createId();
    clientId = createId();
    const hash = await hashPassword(password);
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: "COMPANY",
        name: "ЕПОС Клиент",
        nameNormalized: "epos klient",
        eik: "175074752",
        vatNumber: "BG175074752",
        registeredAddress: "София",
        legalRepresentative: "Иван",
        email: "billing@epos.test",
        isActive: true,
      },
    });
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: officeId,
          email: "office-epos@test.local",
          name: "Офис Едно",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: office2Id,
          email: "office2-epos@test.local",
          name: "Офис Две",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: fieldId,
          email: "field-epos@test.local",
          name: "Терен",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: officeId });
    office = await login("office-epos@test.local");
    office2 = await login("office2-epos@test.local");
    field = await login("field-epos@test.local");
  });

  async function login(email: string) {
    const res = await ctx.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: ORIGIN,
      payload: { email, password },
    });
    expect(res.statusCode).toBe(200);
    const raw = res.headers["set-cookie"];
    return parseCookies(Array.isArray(raw) ? raw : raw ? [String(raw)] : []);
  }

  const as = (cookies: Record<string, string>) => ({
    ...ORIGIN,
    cookie: cookieHeader(cookies),
  });

  async function createInvoice() {
    const create = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: as(office),
      payload: {
        clientId,
        lines: [
          { description: "Услуга", quantity: "1", unitPrice: "100.00", vatRate: "20.00" },
        ],
      },
    });
    expect(create.statusCode).toBe(201);
    const draft = create.json() as { id: string };
    const issued = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${draft.id}/issue`,
      headers: as(office),
      payload: {},
    });
    expect(issued.statusCode).toBe(200);
    return issued.json() as { id: string; number: string; grossAmount: string };
  }

  async function addTerminal(
    tid: string,
    label: string,
    userIds: string[],
    cookies = office,
  ) {
    const res = await ctx.inject({
      method: "POST",
      url: "/api/mypos/terminals",
      headers: as(cookies),
      payload: { tid, label, userIds },
    });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; tid: string; label: string };
  }

  function pay(invoiceId: string, cookies: Record<string, string>, terminalId?: string) {
    return ctx.inject({
      method: "POST",
      url: `/api/invoices/${invoiceId}/epos-payment`,
      headers: as(cookies),
      payload: terminalId ? { terminalId } : {},
    });
  }

  async function postNotify(body: string, signature = sign(body)) {
    return ctx.inject({
      method: "POST",
      url: "/api/mypos/epos-webhook",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-mypos-signature": signature,
      },
      payload: body,
    });
  }

  it("refuses a payment when the user has no terminal", async () => {
    const invoice = await createInvoice();
    const res = await pay(invoice.id, office);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe(ErrorCode.NO_TERMINAL_ASSIGNED);
    expect(epos.create).not.toHaveBeenCalled();
  });

  it("lets two assigned users charge the same terminal", async () => {
    const terminal = await addTerminal(TID_A, "Склад", [officeId, office2Id]);
    const first = await createInvoice();
    const second = await createInvoice();

    const a = await pay(first.id, office);
    const b = await pay(second.id, office2);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(a.json().tid).toBe(TID_A);
    expect(b.json().tid).toBe(TID_A);
    expect(a.json().terminalId).toBe(terminal.id);
    expect(epos.create).toHaveBeenCalledTimes(2);
    expect(epos.create.mock.calls[0]?.[0].terminalId).toBe(TID_A);
    expect(epos.create.mock.calls[1]?.[0].terminalId).toBe(TID_A);
  });

  it("asks for a terminal when the user has several, then uses the one they pick", async () => {
    const first = await addTerminal(TID_A, "Алфа", [officeId]);
    const second = await addTerminal(TID_B, "Бета", [officeId]);
    const invoice = await createInvoice();

    const missing = await pay(invoice.id, office);
    expect(missing.statusCode).toBe(422);
    expect(missing.json().code).toBe(ErrorCode.TERMINAL_SELECTION_REQUIRED);

    const chosen = await pay(invoice.id, office, second.id);
    expect(chosen.statusCode).toBe(201);
    expect(chosen.json().tid).toBe(TID_B);
    expect(epos.create.mock.calls.at(-1)?.[0].terminalId).toBe(TID_B);
    expect(first.tid).toBe(TID_A);
  });

  it("records a CARD payment from MPRNotify and ignores a retry", async () => {
    await addTerminal(TID_A, "Склад", [officeId]);
    const invoice = await createInvoice();
    const started = await pay(invoice.id, office);
    expect(started.statusCode).toBe(201);
    const attempt = await ctx.db.prisma.eposPayment.findFirstOrThrow({
      where: { invoiceId: invoice.id },
    });

    const body = notifyBody({
      method: "MPRNotify",
      reference_number: attempt.reference,
      payment_id: attempt.eposPaymentId ?? "",
      tid: TID_A,
      amount: "120.00",
      currency: "EUR",
      status: "Success",
      rrn: "517114115174",
    });
    const ok = await postNotify(body);
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true });

    const payments = await ctx.db.prisma.payment.findMany({ where: { invoiceId: invoice.id } });
    expect(payments).toHaveLength(1);
    expect(payments[0]?.method).toBe("CARD");
    expect(payments[0]?.amount.toString()).toBe("120");
    expect(payments[0]?.createdById).toBe(officeId);

    const again = await postNotify(body);
    expect(again.statusCode).toBe(200);
    expect(await ctx.db.prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1);

    const row = await ctx.db.prisma.eposPayment.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(row.status).toBe("SUCCESS");
    expect(row.rrn).toBe("517114115174");
    expect(row.paymentId).toBe(payments[0]?.id);
  });

  it("rejects a webhook with a bad signature and records nothing", async () => {
    await addTerminal(TID_A, "Склад", [officeId]);
    const invoice = await createInvoice();
    await pay(invoice.id, office);
    const attempt = await ctx.db.prisma.eposPayment.findFirstOrThrow({
      where: { invoiceId: invoice.id },
    });
    const body = notifyBody({
      method: "MPRNotify",
      reference_number: attempt.reference,
      amount: "120.00",
      currency: "EUR",
      status: "Success",
      rrn: "517114115175",
    });
    const res = await postNotify(body, "deadbeef");
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(await ctx.db.prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0);
    const row = await ctx.db.prisma.eposPayment.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(row.status).toBe("PENDING");
  });

  it("records the payment when status polling sees Success", async () => {
    await addTerminal(TID_A, "Склад", [officeId]);
    const invoice = await createInvoice();
    const started = await pay(invoice.id, office);
    expect(started.statusCode).toBe(201);
    const paymentId = (started.json() as { eposPaymentId: string }).eposPaymentId;

    epos.get.mockResolvedValue({
      success: true,
      paymentId,
      status: "Success",
      rrn: "517114115180",
    });

    const status = await ctx.inject({
      method: "GET",
      url: `/api/invoices/${invoice.id}/epos-payment/status`,
      headers: as(office),
    });
    expect(status.statusCode).toBe(200);
    const body = status.json() as {
      outstanding: string;
      payment: { status: string; paymentId: string | null };
    };
    expect(body.payment.status).toBe("SUCCESS");
    expect(body.payment.paymentId).toBeTruthy();
    expect(body.outstanding).toBe("0.00");

    const again = await ctx.inject({
      method: "GET",
      url: `/api/invoices/${invoice.id}/epos-payment/status`,
      headers: as(office),
    });
    expect(again.statusCode).toBe(200);
    expect(await ctx.db.prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1);
  });

  it("marks a declined notify without a payment row", async () => {
    await addTerminal(TID_A, "Склад", [officeId]);
    const invoice = await createInvoice();
    await pay(invoice.id, office);
    const attempt = await ctx.db.prisma.eposPayment.findFirstOrThrow({
      where: { invoiceId: invoice.id },
    });
    const body = notifyBody({
      method: "MPRNotify",
      reference_number: attempt.reference,
      amount: "120.00",
      currency: "EUR",
      status: "Rejected",
      rrn: "517114115190",
    });
    const res = await postNotify(body);
    expect(res.statusCode).toBe(200);
    expect(await ctx.db.prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0);
    const row = await ctx.db.prisma.eposPayment.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(row.status).toBe("DECLINED");
  });

  it("sync shows a new terminal and updates online status", async () => {
    const existing = await addTerminal(TID_A, "Склад", [officeId]);
    epos.list.mockResolvedValue({
      success: true,
      pagination: {},
      terminals: [
        { terminalId: TID_A, terminalName: "Склад", status: "Active" },
        { terminalId: TID_B, terminalName: "Нов", status: "Inactive" },
      ],
    });

    const res = await ctx.inject({
      method: "POST",
      url: "/api/mypos/terminals/sync",
      headers: as(office),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      discovered: Array<{ tid: string; label: string; online: boolean }>;
      items: Array<{ id: string; online: boolean }>;
    };
    expect(body.discovered).toEqual([
      { tid: TID_B, label: "Нов", online: false },
    ]);
    expect(body.items.find((item) => item.id === existing.id)?.online).toBe(true);

    const stored = await ctx.db.prisma.myposTerminal.findUniqueOrThrow({
      where: { id: existing.id },
    });
    expect(stored.online).toBe(true);
    expect(await ctx.db.prisma.myposTerminal.count()).toBe(1);
  });

  it("falls back to the other terminal after one is deactivated", async () => {
    const first = await addTerminal(TID_A, "Алфа", [officeId]);
    const second = await addTerminal(TID_B, "Бета", [officeId]);
    const invoice = await createInvoice();

    const off = await ctx.inject({
      method: "DELETE",
      url: `/api/mypos/terminals/${first.id}`,
      headers: as(office),
    });
    expect(off.statusCode).toBe(200);
    expect(off.json().isActive).toBe(false);
    expect(await ctx.db.prisma.myposTerminal.count()).toBe(2);

    const paid = await pay(invoice.id, office);
    expect(paid.statusCode).toBe(201);
    expect(paid.json().tid).toBe(TID_B);
    expect(epos.create.mock.calls.at(-1)?.[0].terminalId).toBe(TID_B);

    await ctx.inject({
      method: "DELETE",
      url: `/api/mypos/terminals/${second.id}`,
      headers: as(office),
    });
    const next = await createInvoice();
    const none = await pay(next.id, office);
    expect(none.statusCode).toBe(422);
    expect(none.json().code).toBe(ErrorCode.NO_TERMINAL_ASSIGNED);
  });

  it("does not let a field user charge an office invoice", async () => {
    await addTerminal(TID_A, "Склад", [fieldId]);
    const invoice = await createInvoice();
    const res = await pay(invoice.id, field);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe(ErrorCode.FIELD_INVOICE_FORBIDDEN);
  });

  it("keeps Prisma connected for the suite", () => {
    expect(ctx.app.get(PrismaService)).toBeTruthy();
  });
});
