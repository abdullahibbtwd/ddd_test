import { createSign, createVerify, generateKeyPairSync } from "node:crypto";
import { ClientKind, createId, ErrorCode, Role } from "@ddcrm/shared";
import type { Job } from "bullmq";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hashPassword } from "../src/auth/password";
import {
  INVOICE_EMAIL_JOB,
  type InvoiceEmailJobData,
} from "../src/invoices/invoices-documents.service";
import { MailQueueService } from "../src/mail/mail-queue.service";
import type { SendMailInput } from "../src/mail/mail.types";
import { PayTokenService } from "../src/mypos/pay-token.service";
import { PaymentsService } from "../src/payments/payments.service";
import { PrismaService } from "../src/prisma/prisma.service";
import { InvoiceEmailProcessor } from "../src/processors/invoice-email.processor";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";
import { configureCompanyProfile } from "./helpers/company-profile";

/**
 * Task 32: myPOS online payment links, end to end against a real Postgres.
 *
 * No network: the SDK only signs / verifies locally. A throw-away RSA key pair
 * stands in for the merchant key (signing the checkout form) and for myPOS
 * (signing the IPCPurchaseNotify webhook, whose certificate is the pack's `pc`).
 */
const password = "correct-horse-battery";
const ORIGIN = { origin: "http://localhost:5173" };
const CHECKOUT_URL = "https://www.mypos.com/vmp/checkout-test/";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const configPack = Buffer.from(
  JSON.stringify({
    sid: "000000000000010",
    cn: "61938166610",
    pk: privateKey,
    pc: publicKey,
    idx: 1,
  }),
).toString("base64");

/** myPOS signature scheme: base64(values joined by "-"), RSA-SHA256, base64. */
function sign(values: string[]): string {
  const signer = createSign("RSA-SHA256");
  signer.update(Buffer.from(values.join("-")).toString("base64"));
  return signer.sign(privateKey, "base64");
}

function verifyFormSignature(fields: Record<string, string>): boolean {
  const { Signature, ...rest } = fields;
  const verifier = createVerify("RSA-SHA256");
  verifier.update(Buffer.from(Object.values(rest).join("-")).toString("base64"));
  return verifier.verify(publicKey, Signature!, "base64");
}

const orderIdPattern = (number: string) => new RegExp(`^${number}-[A-Z2-9]{8}$`);

function notifyBody(
  orderId: string,
  amount: string,
  trnref: string,
  overrides: Record<string, string> = {},
): string {
  const fields: Record<string, string> = {
    IPCmethod: "IPCPurchaseNotify",
    SID: "000000000000010",
    Amount: amount,
    Currency: "EUR",
    OrderID: orderId,
    IPC_Trnref: trnref,
    RequestDateTime: "2026-12-16 10:00:00",
    ...overrides,
  };
  const signature = sign(Object.values(fields));
  return new URLSearchParams({ ...fields, Signature: signature }).toString();
}

async function login(ctx: AuthTestContext, email: string) {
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

describe("myPOS payment links (Task 32)", () => {
  let ctx: AuthTestContext;
  let office: Record<string, string>;
  let field: Record<string, string>;
  let admin: Record<string, string>;
  let officeId: string;
  let adminId: string;
  let clientId: string;
  const saved = {
    pack: process.env.MYPOS_CONFIG_PACK,
    url: process.env.MYPOS_CHECKOUT_URL,
    notify: process.env.MYPOS_NOTIFY_URL,
  };

  beforeAll(async () => {
    process.env.MYPOS_CONFIG_PACK = configPack;
    process.env.MYPOS_CHECKOUT_URL = CHECKOUT_URL;
    // A developer's .env may point this at a tunnel; tests expect the APP_URL default.
    process.env.MYPOS_NOTIFY_URL = "";
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
    for (const [key, value] of [
      ["MYPOS_CONFIG_PACK", saved.pack],
      ["MYPOS_CHECKOUT_URL", saved.url],
      ["MYPOS_NOTIFY_URL", saved.notify],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(async () => {
    await ctx.db.resetDb();
    officeId = createId();
    adminId = createId();
    clientId = createId();
    const hash = await hashPassword(password);
    await ctx.db.prisma.client.create({
      data: {
        id: clientId,
        kind: ClientKind.COMPANY,
        name: "Линк Клиент",
        nameNormalized: "link klient",
        eik: "175074752",
        vatNumber: "BG175074752",
        registeredAddress: "София",
        legalRepresentative: "Иван",
        email: "billing@link.test",
        isActive: true,
      },
    });
    await ctx.db.prisma.user.createMany({
      data: [
        {
          id: officeId,
          email: "office-link@test.local",
          name: "Office Link",
          role: Role.OFFICE,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: createId(),
          email: "field-link@test.local",
          name: "Field Link",
          role: Role.FIELD,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
        {
          id: adminId,
          email: "admin-link@test.local",
          name: "Admin Link",
          role: Role.ADMIN,
          passwordHash: hash,
          passwordChangedAt: new Date(),
        },
      ],
    });
    await configureCompanyProfile(ctx.db.prisma, { updatedById: officeId });
    office = await login(ctx, "office-link@test.local");
    field = await login(ctx, "field-link@test.local");
    admin = await login(ctx, "admin-link@test.local");
  });

  const asOffice = () => ({ ...ORIGIN, cookie: cookieHeader(office) });
  const asAdmin = () => ({ ...ORIGIN, cookie: cookieHeader(admin) });

  /** 100.00 net + 20% VAT = 120.00 gross. */
  async function createInvoice(issue = true) {
    const create = await ctx.inject({
      method: "POST",
      url: "/api/invoices",
      headers: asOffice(),
      payload: {
        clientId,
        lines: [
          { description: "Услуга", quantity: "1", unitPrice: "100.00", vatRate: "20.00" },
        ],
      },
    });
    expect(create.statusCode).toBe(201);
    const draft = create.json() as { id: string };
    if (!issue) return { id: draft.id, number: null as string | null };
    const res = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${draft.id}/issue`,
      headers: asOffice(),
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { id: string; number: string; grossAmount: string };
    expect(body.grossAmount).toBe("120.00");
    return { id: body.id, number: body.number as string | null };
  }

  /** OrderID of the newest checkout generated for an invoice. */
  async function orderOf(invoiceId: string): Promise<string> {
    const row = await ctx.db.prisma.paymentLink.findFirstOrThrow({
      where: { invoiceId },
      orderBy: { createdAt: "desc" },
      select: { orderId: true },
    });
    return row.orderId;
  }
  const link = (id: string, headers: Record<string, string> = asOffice()) =>
    ctx.inject({
      method: "POST",
      url: `/api/invoices/${id}/payment-link`,
      headers,
      payload: {},
    });

  const webhook = (body: string) =>
    ctx.inject({
      method: "POST",
      url: "/api/mypos/webhook",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: body,
    });

  const status = (id: string) =>
    ctx.inject({
      method: "GET",
      url: `/api/invoices/${id}/payment-link/status`,
      headers: asOffice(),
    });

  async function paymentsOf(invoiceId: string) {
    return ctx.db.prisma.payment.findMany({
      where: { invoiceId },
      orderBy: { createdAt: "asc" },
    });
  }

  it("generates a signed form for the outstanding balance (OrderID = invoice number + unique suffix)", async () => {
    const inv = await createInvoice();
    const res = await link(inv.id);
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      fields: Record<string, string>;
      checkoutUrl: string;
      amount: string;
      invoiceNumber: string;
    };
    expect(body.checkoutUrl).toBe(CHECKOUT_URL);
    expect(body.amount).toBe("120.00");
    expect(body.invoiceNumber).toBe(inv.number);
    expect(body.fields.OrderID).toMatch(orderIdPattern(inv.number!));
    expect(body.fields.IPCmethod).toBe("IPCPurchase");
    expect(body.fields.SID).toBe("000000000000010");
    expect(Number(body.fields.Amount)).toBe(120);
    expect(body.fields.Currency).toBe("EUR");
    expect(body.fields.URL_Notify).toBe("http://localhost:5173/api/mypos/webhook");
    expect(body.fields.URL_OK).toBe(
      `http://localhost:5173/api/mypos/return/ok/${inv.id}`,
    );
    expect(body.fields.URL_Cancel).toBe(
      `http://localhost:5173/api/mypos/return/cancel/${inv.id}`,
    );
    expect(verifyFormSignature(body.fields)).toBe(true);
    // The private key / pack must never leak to the browser.
    expect(JSON.stringify(body)).not.toContain("PRIVATE KEY");

    const st = (await status(inv.id)).json() as {
      linkGenerated: boolean;
      outstanding: string;
      lastLink: { paid: boolean; amount: string } | null;
    };
    expect(st.linkGenerated).toBe(true);
    expect(st.outstanding).toBe("120.00");
    expect(st.lastLink).toMatchObject({ paid: false, amount: "120.00" });
  });

  it("return URL: myPOS's cross-site POST (foreign Origin, no cookies) is bounced to the invoice page with a 303", async () => {
    const id = "01a27e26-d0cd-74cc-b8c7-9bc11a6e0125";
    for (const [result, method] of [
      ["ok", "POST"],
      ["cancel", "POST"],
      ["ok", "GET"],
    ] as const) {
      const res = await ctx.inject({
        method,
        url: `/api/mypos/return/${result}/${id}`,
        headers: {
          origin: "https://www.mypos.com",
          ...(method === "POST"
            ? { "content-type": "application/x-www-form-urlencoded" }
            : {}),
        },
        payload: method === "POST" ? "OrderID=1&IPC_Trnref=2" : undefined,
      });
      expect(res.statusCode, `${method} ${result}`).toBe(303);
      expect(res.headers.location).toBe(
        `http://localhost:5173/invoices/${id}?payment=${result}`,
      );
    }
  });

  it("return URL: junk parameters never produce an open redirect", async () => {
    for (const url of [
      "/api/mypos/return/ok/not-a-uuid",
      "/api/mypos/return/evil/01a27e26-d0cd-74cc-b8c7-9bc11a6e0125",
      "/api/mypos/return/ok/%2F%2Fevil.example",
    ]) {
      const res = await ctx.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(303);
      expect(res.headers.location).toBe("http://localhost:5173/invoices");
    }
  });

  // --- Public pay page (the "Pay online" button in invoice e-mails) -------------

  const PAY_URL_RE = /^http:\/\/localhost:5173\/pay\/([A-Za-z0-9_-]{43})$/;
  const tokenOf = (payUrl: string) => PAY_URL_RE.exec(payUrl)![1]!;
  const publicGet = (token: string) =>
    ctx.inject({ method: "GET", url: `/api/pay/${token}` });
  const publicCheckout = (token: string) =>
    ctx.inject({
      method: "POST",
      url: `/api/pay/${token}/checkout`,
      headers: ORIGIN,
      payload: {},
    });

  it("pay page: generating a link also creates the invoice's stable public pay URL", async () => {
    const inv = await createInvoice();
    const first = (await link(inv.id)).json() as { payUrl: string };
    expect(first.payUrl).toMatch(PAY_URL_RE);
    const second = (await link(inv.id)).json() as { payUrl: string };
    expect(second.payUrl).toBe(first.payUrl);

    const st = (await status(inv.id)).json() as {
      payUrl: string | null;
      gatewayConfigured: boolean;
    };
    expect(st).toMatchObject({ payUrl: first.payUrl, gatewayConfigured: true });
    expect(
      await ctx.db.prisma.invoicePayToken.count({ where: { invoiceId: inv.id } }),
    ).toBe(1);
  });

  it("pay page: public summary needs no login and shows only the basics; bad tokens are plain 404s", async () => {
    const inv = await createInvoice();
    const token = tokenOf(((await link(inv.id)).json() as { payUrl: string }).payUrl);

    const res = await publicGet(token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      invoiceNumber: inv.number,
      clientName: expect.any(String),
      amount: "120.00",
      currency: "EUR",
      dueDate: expect.anything(),
      state: "PAYABLE",
    });

    for (const bad of ["nope", "A".repeat(43), "x".repeat(90)]) {
      const r = await publicGet(bad);
      expect(r.statusCode, bad).toBe(404);
      expect((await publicCheckout(bad)).statusCode, bad).toBe(404);
    }
  });

  it("pay page: checkout signs the live balance, returns to the pay page, and the webhook pays it", async () => {
    const inv = await createInvoice();
    const token = tokenOf(((await link(inv.id)).json() as { payUrl: string }).payUrl);

    // Partial payment recorded by the office first: the page must charge what is left.
    const partial = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${inv.id}/payments`,
      headers: asOffice(),
      payload: { amount: "20.00", method: "BANK_TRANSFER", paidAt: "2026-12-16" },
    });
    expect(partial.statusCode).toBe(201);

    const res = await publicCheckout(token);
    expect(res.statusCode).toBe(201);
    const body = res.json() as {
      fields: Record<string, string>;
      amount: string;
      checkoutUrl: string;
    };
    expect(body.amount).toBe("100.00");
    expect(Number(body.fields.Amount)).toBe(100);
    expect(body.fields.URL_OK).toBe(`http://localhost:5173/api/pay/${token}/return/ok`);
    expect(body.fields.URL_Cancel).toBe(
      `http://localhost:5173/api/pay/${token}/return/cancel`,
    );
    expect(verifyFormSignature(body.fields)).toBe(true);

    const hook = await webhook(notifyBody(body.fields.OrderID!, "100.00", "TRN-PAY-1"));
    expect(hook.statusCode).toBe(200);

    const rows = await paymentsOf(inv.id);
    const card = rows.find((r) => r.method === "CARD")!;
    expect(card.createdById).toBe(officeId); // the user who created the token
    expect(card.collectedByUserId).toBeNull();

    const after = (await publicGet(token)).json() as { state: string; amount: string };
    expect(after).toMatchObject({ state: "PAID", amount: "0.00" });
    expect((await publicCheckout(token)).statusCode).toBe(422);
  });

  it("pay page: cancelled invoice is UNAVAILABLE and cannot start a checkout", async () => {
    const inv = await createInvoice();
    const token = tokenOf(((await link(inv.id)).json() as { payUrl: string }).payUrl);
    const cancel = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${inv.id}/cancel`,
      headers: asAdmin(),
      payload: { reason: "тест анулиране" },
    });
    expect(cancel.statusCode).toBe(200);

    expect((await publicGet(token)).json()).toMatchObject({
      state: "UNAVAILABLE",
      amount: "0.00",
    });
    expect((await publicCheckout(token)).statusCode).toBe(409);
  });

  it("pay page: myPOS return POST (foreign Origin) is bounced back to the page; junk never redirects off-site", async () => {
    const inv = await createInvoice();
    const token = tokenOf(((await link(inv.id)).json() as { payUrl: string }).payUrl);

    for (const [method, result] of [
      ["POST", "ok"],
      ["POST", "cancel"],
      ["GET", "ok"],
    ] as const) {
      const res = await ctx.inject({
        method,
        url: `/api/pay/${token}/return/${result}`,
        headers: {
          origin: "https://www.mypos.com",
          ...(method === "POST"
            ? { "content-type": "application/x-www-form-urlencoded" }
            : {}),
        },
        payload: method === "POST" ? "OrderID=1" : undefined,
      });
      expect(res.statusCode).toBe(303);
      expect(res.headers.location).toBe(
        `http://localhost:5173/pay/${token}?result=${result}`,
      );
    }
    for (const url of [`/api/pay/${token}/return/evil`, "/api/pay/short/return/ok"]) {
      const res = await ctx.inject({ method: "GET", url });
      expect(res.statusCode, url).toBe(303);
      expect(res.headers.location).toBe("http://localhost:5173");
    }
  });

  // --- invoice e-mail with the "Pay online" button -----------------------------

  async function sendInvoiceEmail(invoiceId: string, includePaymentLink: boolean) {
    const sent: SendMailInput[] = [];
    const processor = new InvoiceEmailProcessor(
      ctx.app.get(PrismaService),
      { renderById: async () => Buffer.from("%PDF-test") } as never,
      {
        send: async (input: SendMailInput) => {
          sent.push(input);
        },
      },
      ctx.app.get(PaymentsService),
      ctx.app.get(PayTokenService),
    );
    const emailEventId = createId();
    await ctx.db.prisma.emailEvent.create({
      data: {
        id: emailEventId,
        invoiceId,
        toAddress: "client@example.com",
        jobId: `inv-email-${emailEventId}`,
      },
    });
    await processor.process({
      id: emailEventId,
      name: INVOICE_EMAIL_JOB,
      data: {
        invoiceId,
        emailEventId,
        to: "client@example.com",
        attempt: 1,
        includePaymentLink,
        sentById: officeId,
      } satisfies InvoiceEmailJobData,
      opts: { attempts: 1 },
      attemptsMade: 0,
    } as Job<InvoiceEmailJobData>);
    expect(sent).toHaveLength(1);
    return sent[0]!;
  }

  it("e-mail: adds a 'Pay online' button + plain link with the outstanding amount, and attaches the PDF", async () => {
    const inv = await createInvoice();
    const mail = await sendInvoiceEmail(inv.id, true);

    const token = (
      await ctx.db.prisma.invoicePayToken.findUniqueOrThrow({
        where: { invoiceId: inv.id },
      })
    ).token;
    const payUrl = `http://localhost:5173/pay/${token}`;
    expect(mail.subject).toBe(`Фактура ${inv.number}`);
    expect(mail.html).toContain(`href="${payUrl}"`);
    expect(mail.html).toContain("Плати онлайн с карта");
    expect(mail.html).toContain("120,00");
    expect(mail.text).toContain(payUrl);
    expect(mail.attachments?.[0]?.contentType).toBe("application/pdf");
  });

  it("e-mail: no button when opted out, when already paid, or when the gateway is off", async () => {
    const optedOut = await createInvoice();
    const m1 = await sendInvoiceEmail(optedOut.id, false);
    expect(m1.html).not.toContain("/pay/");
    expect(m1.html).not.toContain("Плати онлайн");
    expect(
      await ctx.db.prisma.invoicePayToken.count({ where: { invoiceId: optedOut.id } }),
    ).toBe(0);

    const paid = await createInvoice();
    await link(paid.id);
    expect(
      (await webhook(notifyBody(await orderOf(paid.id), "120.00", "TRN-MAIL-1")))
        .statusCode,
    ).toBe(200);
    const m2 = await sendInvoiceEmail(paid.id, true);
    expect(m2.html).not.toContain("Плати онлайн");

    const off = await createInvoice();
    const tokens = ctx.app.get(PayTokenService);
    Object.defineProperty(tokens, "gatewayConfigured", {
      get: () => false,
      configurable: true,
    });
    try {
      const m3 = await sendInvoiceEmail(off.id, true);
      expect(m3.html).not.toContain("Плати онлайн");
    } finally {
      delete (tokens as unknown as Record<string, unknown>).gatewayConfigured;
    }
  });

  it("status reports no link before one is generated", async () => {
    const inv = await createInvoice();
    const st = (await status(inv.id)).json() as {
      linkGenerated: boolean;
      lastLink: unknown;
    };
    expect(st.linkGenerated).toBe(false);
    expect(st.lastLink).toBeNull();
  });

  it("enforces roles and invoice state", async () => {
    const inv = await createInvoice();
    expect(
      (
        await ctx.inject({
          method: "POST",
          url: `/api/invoices/${inv.id}/payment-link`,
          headers: ORIGIN,
          payload: {},
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await link(inv.id, { ...ORIGIN, cookie: cookieHeader(field) })).statusCode,
    ).toBe(403);

    const draft = await createInvoice(false);
    const draftRes = await link(draft.id);
    expect(draftRes.statusCode).toBe(409);
    expect(draftRes.json().code).toBe(ErrorCode.INVOICE_NOT_ISSUED);

    const missing = await link(createId());
    expect(missing.statusCode).toBe(404);
  });

  it("webhook: valid signature records a CARD payment, answers 200 OK and is idempotent", async () => {
    const inv = await createInvoice();
    await link(inv.id);

    const body = notifyBody(await orderOf(inv.id), "120.00", "TRN-0001");
    const res = await webhook(body);
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe("OK");
    expect(res.headers["content-type"]).toContain("text/plain");

    const rows = await paymentsOf(inv.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      method: "CARD",
      createdById: officeId,
      collectedByUserId: null,
    });
    expect(rows[0]!.amount.toString()).toBe("120");
    expect(rows[0]!.notes).toContain("TRN-0001");

    // myPOS retries: still 200 OK, still exactly one payment.
    const retry = await webhook(body);
    expect(retry.statusCode).toBe(200);
    expect(retry.body).toBe("OK");
    expect(await paymentsOf(inv.id)).toHaveLength(1);

    const st = (await status(inv.id)).json() as {
      outstanding: string;
      lastLink: { paid: boolean; transactionRef: string | null; paidAt: string | null };
    };
    expect(st.outstanding).toBe("0.00");
    expect(st.lastLink).toMatchObject({ paid: true, transactionRef: "TRN-0001" });
    expect(st.lastLink.paidAt).not.toBeNull();

    // Nothing left to pay → 422.
    const again = await link(inv.id);
    expect(again.statusCode).toBe(422);
    expect(again.json().code).toBe(ErrorCode.INVOICE_ALREADY_PAID);

    // Audit trail: attributed to the webhook, never source=system.
    const audit = await ctx.db.prisma.auditLog.findFirst({
      where: { entityType: "payments", entityId: rows[0]!.id },
    });
    expect(audit).toMatchObject({ source: "api", actorLabel: "webhook:mypos" });
  });

  it("webhook: the client gets a 'payment received' e-mail once, even when myPOS retries", async () => {
    const queue = ctx.app.get(MailQueueService);
    const enqueue = vi.spyOn(queue, "enqueue").mockResolvedValue({} as never);
    try {
      const inv = await createInvoice();
      await link(inv.id);
      const body = notifyBody(await orderOf(inv.id), "120.00", "TRN-RECEIPT");
      expect((await webhook(body)).statusCode).toBe(200);

      expect(enqueue).toHaveBeenCalledTimes(1);
      const [mail, opts] = enqueue.mock.calls[0]!;
      expect(mail.to).toBe("billing@link.test");
      expect(mail.subject).toBe(`Плащането е получено — фактура ${inv.number}`);
      expect(mail.html).toContain("Плащането е получено");
      expect(mail.html).toContain("TRN-RECEIPT");
      expect(mail.html).toContain("платена изцяло");
      expect(opts).toMatchObject({ jobId: "payment-receipt-TRN-RECEIPT" });

      // myPOS retry: still 200 OK, no second e-mail.
      expect((await webhook(body)).statusCode).toBe(200);
      expect(enqueue).toHaveBeenCalledTimes(1);

      // A broken queue never turns a recorded payment into a webhook failure.
      enqueue.mockRejectedValue(new Error("redis down"));
      const inv2 = await createInvoice();
      await link(inv2.id);
      const res = await webhook(
        notifyBody(await orderOf(inv2.id), "120.00", "TRN-RECEIPT-2"),
      );
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe("OK");
      expect(await paymentsOf(inv2.id)).toHaveLength(1);
    } finally {
      enqueue.mockRestore();
    }
  });

  it("webhook: bad / tampered / missing signature → 400 and nothing recorded", async () => {
    const inv = await createInvoice();
    await link(inv.id);

    const good = notifyBody(await orderOf(inv.id), "120.00", "TRN-X");
    const tampered = good.replace("Amount=120.00", "Amount=1.00");
    for (const body of [
      tampered,
      good.replace(/Signature=[^&]*/, "Signature=AAAA"),
      good.replace(/&Signature=.*$/, ""),
      "",
    ]) {
      const res = await webhook(body);
      expect(res.statusCode).toBe(400);
    }
    // JSON bodies are not a myPOS format.
    const json = await ctx.inject({
      method: "POST",
      url: "/api/mypos/webhook",
      payload: { a: 1 },
    });
    expect(json.statusCode).toBe(400);
    expect(await paymentsOf(inv.id)).toHaveLength(0);
  });

  it("webhook: signed notification for an unknown order → 404 (myPOS cancels it)", async () => {
    const res = await webhook(notifyBody("9999999999", "10.00", "TRN-UNKNOWN"));
    expect(res.statusCode).toBe(404);
  });

  it("webhook: IPCPurchaseRollback is acknowledged without recording anything", async () => {
    const inv = await createInvoice();
    await link(inv.id);
    const res = await webhook(
      notifyBody(await orderOf(inv.id), "120.00", "TRN-RB", {
        IPCmethod: "IPCPurchaseRollback",
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(await paymentsOf(inv.id)).toHaveLength(0);
  });

  it("webhook: refuses (422) a payment above the outstanding balance so myPOS cancels it", async () => {
    const inv = await createInvoice();
    await link(inv.id);
    // Office meanwhile records 100.00 by bank transfer → only 20.00 left.
    const manual = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${inv.id}/payments`,
      headers: asOffice(),
      payload: { amount: "100.00", method: "BANK_TRANSFER", paidAt: "2026-12-16" },
    });
    expect(manual.statusCode).toBe(201);

    const res = await webhook(notifyBody(await orderOf(inv.id), "120.00", "TRN-OVER"));
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe(ErrorCode.PAYMENT_EXCEEDS_OUTSTANDING);
    expect(await paymentsOf(inv.id)).toHaveLength(1);
    const st = (await status(inv.id)).json() as { lastLink: { paid: boolean } };
    expect(st.lastLink.paid).toBe(false);
  });

  it("webhook: invoice cancelled meanwhile → 409, nothing recorded", async () => {
    const inv = await createInvoice();
    await link(inv.id);
    const cancel = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${inv.id}/cancel`,
      headers: asAdmin(),
      payload: { reason: "Грешка при издаване" },
    });
    expect(cancel.statusCode).toBeLessThan(300);

    const res = await webhook(notifyBody(await orderOf(inv.id), "120.00", "TRN-CXL"));
    expect(res.statusCode).toBe(409);
    expect(await paymentsOf(inv.id)).toHaveLength(0);
  });

  it("partial payments: link uses the remaining balance; every attempt gets a fresh OrderID", async () => {
    const inv = await createInvoice();
    const bank = await ctx.inject({
      method: "POST",
      url: `/api/invoices/${inv.id}/payments`,
      headers: asOffice(),
      payload: { amount: "40.00", method: "BANK_TRANSFER", paidAt: "2026-12-16" },
    });
    expect(bank.statusCode).toBe(201);

    const first = (await link(inv.id)).json() as {
      amount: string;
      fields: Record<string, string>;
    };
    expect(first.amount).toBe("80.00");
    expect(first.fields.OrderID).toMatch(orderIdPattern(inv.number!));

    // Customer pays 50.00 of it (a card could be declined for the rest, etc.).
    expect(
      (await webhook(notifyBody(await orderOf(inv.id), "50.00", "TRN-P1"))).statusCode,
    ).toBe(200);

    const second = (await link(inv.id)).json() as {
      amount: string;
      fields: Record<string, string>;
    };
    expect(second.amount).toBe("30.00");
    expect(second.fields.OrderID).toMatch(orderIdPattern(inv.number!));
    expect(second.fields.OrderID).not.toBe(first.fields.OrderID);

    // The new order id resolves back to the right invoice.
    expect(
      (await webhook(notifyBody(second.fields.OrderID!, "30.00", "TRN-P2"))).statusCode,
    ).toBe(200);
    const st = (await status(inv.id)).json() as { outstanding: string };
    expect(st.outstanding).toBe("0.00");
    expect((await paymentsOf(inv.id)).map((p) => p.method)).toEqual([
      "BANK_TRANSFER",
      "CARD",
      "CARD",
    ]);
  });

  it("regenerating an unpaid link gives a new OrderID and the webhook pays the latest link once", async () => {
    const inv = await createInvoice();
    const first = (await link(inv.id)).json() as { fields: Record<string, string> };
    const again = (await link(inv.id)).json() as { fields: Record<string, string> };
    expect(again.fields.OrderID).toMatch(orderIdPattern(inv.number!));
    expect(again.fields.OrderID).not.toBe(first.fields.OrderID);

    expect(
      (await webhook(notifyBody(await orderOf(inv.id), "120.00", "TRN-R"))).statusCode,
    ).toBe(200);
    expect(await paymentsOf(inv.id)).toHaveLength(1);
    const paidLinks = await ctx.db.prisma.paymentLink.count({
      where: { invoiceId: inv.id, paidAt: { not: null } },
    });
    expect(paidLinks).toBe(1);
  });
});
