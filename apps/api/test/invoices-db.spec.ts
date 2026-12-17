import { createId } from "@ddcrm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { startTestDb, type TestDb } from "./helpers/db";

/**
 * Constraint / trigger tests that bypass the API and talk to Postgres directly.
 */
describe("invoices DB constraints", () => {
  let db: TestDb;
  let clientId: string;
  let siteId: string;
  let userId: string;
  let visitId: string;

  beforeAll(async () => {
    db = await startTestDb();
  }, 180_000);

  afterAll(async () => {
    await db.stop();
  });

  beforeEach(async () => {
    await db.resetDb();
    const areaId = createId();
    clientId = createId();
    const typeId = createId();
    siteId = createId();
    userId = createId();
    visitId = createId();

    await db.prisma.area.create({ data: { id: areaId, name: "A", isActive: true } });
    await db.prisma.client.create({
      data: {
        id: clientId,
        kind: "INDIVIDUAL",
        name: "Client",
        nameNormalized: "client",
        eik: "175074752",
        isActive: true,
      },
    });
    await db.prisma.siteType.create({
      data: { id: typeId, name: "Офис", isActive: true },
    });
    await db.prisma.site.create({
      data: {
        id: siteId,
        clientId,
        areaId,
        siteTypeId: typeId,
        name: "Site",
        address: "Addr",
        status: "ACTIVE",
      },
    });
    const passwordHash = await hashPassword("test-password-ok");
    await db.prisma.user.create({
      data: {
        id: userId,
        email: "inv-db@test.local",
        name: "Inv",
        role: "OFFICE",
        passwordHash,
        passwordChangedAt: new Date(),
      },
    });

    // Deferred employee constraint requires visit+LEAD in the same transaction.
    // eslint-disable-next-line no-restricted-syntax -- setup visit+employee
    await db.prisma.$transaction(async (tx) => {
      // eslint-disable-next-line no-restricted-syntax -- setup visit+employee
      await tx.$executeRawUnsafe(`
        INSERT INTO visits (
          id, site_id, visit_date, treatment_type, charged_amount, rate_includes_vat,
          status, created_by, created_at, updated_at, client_mutation_id
        ) VALUES (
          '${visitId}'::uuid, '${siteId}'::uuid, '2026-11-01'::date, 'INSECT_CONTROL',
          100.00, false, 'ACTIVE', '${userId}'::uuid, NOW(), NOW(), '${createId()}'::uuid
        )
      `);
      // eslint-disable-next-line no-restricted-syntax -- setup visit+employee
      await tx.$executeRawUnsafe(`
        INSERT INTO visit_employees (id, visit_id, user_id, role_on_visit)
        VALUES ('${createId()}'::uuid, '${visitId}'::uuid, '${userId}'::uuid, 'LEAD')
      `);
    });
  });

  async function insertIssuedInvoice(opts?: { id?: string; number?: string }) {
    const id = opts?.id ?? createId();
    const number = opts?.number ?? "0000000001";
    // eslint-disable-next-line no-restricted-syntax -- insert issued row for immutability tests
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO invoices (
        id, number, status, document_type, client_id, issued_at, issued_by,
        client_legal_name, client_eik, client_vat_number,
        client_registered_address, client_legal_representative,
        currency, net_amount, vat_amount, gross_amount, billing_month, due_date,
        created_by, created_at, updated_at
      ) VALUES (
        '${id}'::uuid, '${number}', 'ISSUED', 'INVOICE', '${clientId}'::uuid, NOW(), '${userId}'::uuid,
        'Client', '175074752', '', '', '',
        'EUR', 100.00, 20.00, 120.00, DATE '2026-09-01', (NOW() AT TIME ZONE 'Europe/Sofia')::date + 30,
        '${userId}'::uuid, NOW(), NOW()
      )
    `);
    const lineId = createId();
    // eslint-disable-next-line no-restricted-syntax -- insert issued line
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO invoice_lines (
        id, invoice_id, line_no, description, quantity, unit_price, vat_rate,
        line_total, vat_amount
      ) VALUES (
        '${lineId}'::uuid, '${id}'::uuid, 1, 'Line', 1.000, 100.00, 20.00, 100.00, 20.00
      )
    `);
    return { id, lineId };
  }

  it("rejects UPDATE of issued invoice with SQLSTATE 23P02 and writes 0 audit rows", async () => {
    const { id } = await insertIssuedInvoice();
    const beforeUpdate = await db.prisma.auditLog.count({
      where: { entityType: "invoices", entityId: id, action: "UPDATE" },
    });

    await expect(
      // eslint-disable-next-line no-restricted-syntax -- immutability test
      db.prisma.$executeRawUnsafe(`
        UPDATE invoices SET notes = 'hack' WHERE id = '${id}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);

    const afterUpdate = await db.prisma.auditLog.count({
      where: { entityType: "invoices", entityId: id, action: "UPDATE" },
    });
    expect(afterUpdate).toBe(beforeUpdate);
  });

  it("rejects DELETE of issued invoice with SQLSTATE 23P02", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000002" });
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- immutability test
      db.prisma.$executeRawUnsafe(`
        DELETE FROM invoices WHERE id = '${id}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);
  });

  it("rejects UPDATE of line on issued invoice with SQLSTATE 23P02", async () => {
    const { lineId } = await insertIssuedInvoice({ number: "0000000003" });
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- immutability test
      db.prisma.$executeRawUnsafe(`
        UPDATE invoice_lines SET description = 'hack' WHERE id = '${lineId}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);
  });

  it("allows issued UPDATE when app.allow_issued_invoice_mutation is set, but never the number", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000004" });
    // eslint-disable-next-line no-restricted-syntax -- flag must share the UPDATE transaction
    await db.prisma.$transaction(async (tx) => {
      // eslint-disable-next-line no-restricted-syntax -- admin amendment flag
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.allow_issued_invoice_mutation', 'true', true)`,
      );
      // eslint-disable-next-line no-restricted-syntax -- allowed issued notes write
      await tx.$executeRawUnsafe(
        `UPDATE invoices SET notes = 'admin correction' WHERE id = '${id}'::uuid`,
      );
    });
    const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.notes).toBe("admin correction");
    expect(row.number).toBe("0000000004");

    await expect(
      // eslint-disable-next-line no-restricted-syntax -- number must stay
      db.prisma.$transaction(async (tx) => {
        // eslint-disable-next-line no-restricted-syntax -- admin amendment flag
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.allow_issued_invoice_mutation', 'true', true)`,
        );
        // eslint-disable-next-line no-restricted-syntax -- forbidden number rewrite
        await tx.$executeRawUnsafe(
          `UPDATE invoices SET number = '0000009999' WHERE id = '${id}'::uuid`,
        );
      }),
    ).rejects.toThrow(/23P02|immutable/i);
  });

  it("enforces UNIQUE(visit_id) on invoice_visit", async () => {
    const inv1 = createId();
    const inv2 = createId();
    await db.prisma.invoice.create({
      data: {
        id: inv1,
        status: "DRAFT",
        documentType: "INVOICE",
        clientId,
        currency: "EUR",
        netAmount: 0,
        vatAmount: 0,
        grossAmount: 0,
        billingMonth: new Date("2026-09-01T00:00:00.000Z"),
        createdById: userId,
      },
    });
    await db.prisma.invoice.create({
      data: {
        id: inv2,
        status: "DRAFT",
        documentType: "INVOICE",
        clientId,
        currency: "EUR",
        netAmount: 0,
        vatAmount: 0,
        grossAmount: 0,
        billingMonth: new Date("2026-09-01T00:00:00.000Z"),
        createdById: userId,
      },
    });
    await db.prisma.invoiceVisit.create({
      data: { id: createId(), invoiceId: inv1, visitId },
    });
    await expect(
      db.prisma.invoiceVisit.create({
        data: { id: createId(), invoiceId: inv2, visitId },
      }),
    ).rejects.toThrow(/unique|P2002|invoice_visit_visit_id/i);
  });

  it("maintains draft invoice totals from line inserts", async () => {
    const invId = createId();
    await db.prisma.invoice.create({
      data: {
        id: invId,
        status: "DRAFT",
        documentType: "INVOICE",
        clientId,
        currency: "EUR",
        netAmount: 0,
        vatAmount: 0,
        grossAmount: 0,
        billingMonth: new Date("2026-09-01T00:00:00.000Z"),
        createdById: userId,
      },
    });
    await db.prisma.invoiceLine.create({
      data: {
        id: createId(),
        invoiceId: invId,
        lineNo: 1,
        description: "A",
        quantity: "1.000",
        unitPrice: "50.00",
        vatRate: "20.00",
        lineTotal: "50.00",
        vatAmount: "10.00",
      },
    });
    const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id: invId } });
    expect(Number(row.netAmount)).toBe(50);
    expect(Number(row.vatAmount)).toBe(10);
    expect(Number(row.grossAmount)).toBe(60);
  });

  it("seeds invoice_counters default row with next_value >= 1", async () => {
    const counter = await db.prisma.invoiceCounter.findUnique({ where: { id: "default" } });
    expect(counter).not.toBeNull();
    expect(counter!.nextValue).toBeGreaterThanOrEqual(1);
  });

  it("allows UPDATE and DELETE on DRAFT invoices and lines", async () => {
    const invId = createId();
    const lineId = createId();
    await db.prisma.invoice.create({
      data: {
        id: invId,
        status: "DRAFT",
        documentType: "INVOICE",
        clientId,
        currency: "EUR",
        netAmount: 0,
        vatAmount: 0,
        grossAmount: 0,
        billingMonth: new Date("2026-09-01T00:00:00.000Z"),
        createdById: userId,
      },
    });
    await db.prisma.invoiceLine.create({
      data: {
        id: lineId,
        invoiceId: invId,
        lineNo: 1,
        description: "A",
        quantity: "1.000",
        unitPrice: "10.00",
        vatRate: "20.00",
        lineTotal: "10.00",
        vatAmount: "2.00",
      },
    });

    // eslint-disable-next-line no-restricted-syntax -- draft mutability
    await db.prisma.$executeRawUnsafe(`
      UPDATE invoices SET notes = 'ok' WHERE id = '${invId}'::uuid
    `);
    // eslint-disable-next-line no-restricted-syntax -- draft line mutability
    await db.prisma.$executeRawUnsafe(`
      UPDATE invoice_lines SET description = 'B' WHERE id = '${lineId}'::uuid
    `);
    // eslint-disable-next-line no-restricted-syntax -- delete line before invoice (no cascade)
    await db.prisma.$executeRawUnsafe(`
      DELETE FROM invoice_lines WHERE id = '${lineId}'::uuid
    `);
    // eslint-disable-next-line no-restricted-syntax -- draft delete
    await db.prisma.$executeRawUnsafe(`
      DELETE FROM invoices WHERE id = '${invId}'::uuid
    `);
  });

  it("refuses DELETE of DRAFT invoice while lines exist (FK RESTRICT, no cascade)", async () => {
    const invId = createId();
    await db.prisma.invoice.create({
      data: {
        id: invId,
        status: "DRAFT",
        documentType: "INVOICE",
        clientId,
        currency: "EUR",
        netAmount: 0,
        vatAmount: 0,
        grossAmount: 0,
        billingMonth: new Date("2026-09-01T00:00:00.000Z"),
        createdById: userId,
      },
    });
    await db.prisma.invoiceLine.create({
      data: {
        id: createId(),
        invoiceId: invId,
        lineNo: 1,
        description: "A",
        quantity: "1.000",
        unitPrice: "10.00",
        vatRate: "20.00",
        lineTotal: "10.00",
        vatAmount: "2.00",
      },
    });

    await expect(
      // eslint-disable-next-line no-restricted-syntax -- cascade refusal
      db.prisma.$executeRawUnsafe(`
        DELETE FROM invoices WHERE id = '${invId}'::uuid
      `),
    ).rejects.toThrow(/restrict|foreign key|23503/i);
  });

  it("gross_amount = net + vat CHECK fires when totals trigger is disabled", async () => {
    const invId = createId();
    // eslint-disable-next-line no-restricted-syntax -- prove CHECK is a second line of defense
    await db.prisma.$executeRawUnsafe(`
      ALTER TABLE invoice_lines DISABLE TRIGGER USER;
      ALTER TABLE invoices DISABLE TRIGGER USER;
    `);
    try {
      await expect(
        // eslint-disable-next-line no-restricted-syntax -- mismatched totals insert
        db.prisma.$executeRawUnsafe(`
          INSERT INTO invoices (
            id, number, status, document_type, client_id, issued_at, issued_by,
            client_legal_name, client_eik, client_vat_number,
            client_registered_address, client_legal_representative,
            currency, net_amount, vat_amount, gross_amount, billing_month, due_date,
            created_by, created_at, updated_at
          ) VALUES (
            '${invId}'::uuid, '0000000099', 'ISSUED', 'INVOICE', '${clientId}'::uuid, NOW(), '${userId}'::uuid,
            'Client', '175074752', '', '', '',
            'EUR', 100.00, 20.00, 999.00, DATE '2026-09-01', DATE '2026-10-01',
            '${userId}'::uuid, NOW(), NOW()
          )
        `),
      ).rejects.toThrow(/check|gross|23514/i);
    } finally {
      // eslint-disable-next-line no-restricted-syntax -- re-enable triggers
      await db.prisma.$executeRawUnsafe(`
        ALTER TABLE invoice_lines ENABLE TRIGGER USER;
        ALTER TABLE invoices ENABLE TRIGGER USER;
      `);
    }
  });

  /** Raw CREDIT_NOTE insert (net/vat/gross as numeric literals). */
  async function insertCreditNote(opts: {
    originalId: string;
    number: string;
    net: string;
    vat: string;
    gross: string;
    reason?: string;
  }) {
    const id = createId();
    // eslint-disable-next-line no-restricted-syntax -- credit note insert
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO invoices (
        id, number, status, document_type, client_id, issued_at, issued_by,
        client_legal_name, client_eik, client_vat_number,
        client_registered_address, client_legal_representative,
        currency, net_amount, vat_amount, gross_amount, due_date,
        references_invoice_id, credit_note_reason,
        created_by, created_at, updated_at
      ) VALUES (
        '${id}'::uuid, '${opts.number}', 'ISSUED', 'CREDIT_NOTE', '${clientId}'::uuid, NOW(), '${userId}'::uuid,
        'Client', '175074752', '', '', '',
        'EUR', ${opts.net}, ${opts.vat}, ${opts.gross}, (NOW() AT TIME ZONE 'Europe/Sofia')::date + 30,
        '${opts.originalId}'::uuid, '${opts.reason ?? "корекция"}',
        '${userId}'::uuid, NOW(), NOW()
      )
    `);
    return id;
  }

  it("allows a second partial CREDIT_NOTE within the cumulative cap (unique index dropped)", async () => {
    const { id: originalId } = await insertIssuedInvoice({ number: "0000000200" });
    // original gross = 120.00
    await insertCreditNote({
      originalId,
      number: "0000000201",
      net: "20.00",
      vat: "4.00",
      gross: "24.00",
    });
    await insertCreditNote({
      originalId,
      number: "0000000202",
      net: "20.00",
      vat: "4.00",
      gross: "24.00",
    });
    const credits = await db.prisma.invoice.findMany({
      where: { referencesInvoiceId: originalId, documentType: "CREDIT_NOTE" },
    });
    expect(credits).toHaveLength(2);
    const idx = await db.prisma.$queryRaw<{ indexname: string }[]>`
      SELECT indexname FROM pg_indexes
      WHERE tablename = 'invoices' AND indexname = 'invoices_one_credit_note_per_invoice_uidx'
    `;
    expect(idx).toHaveLength(0);
  });

  it("rejects cumulative over-credit with SQLSTATE 23P07", async () => {
    const { id: originalId } = await insertIssuedInvoice({ number: "0000000203" });
    await insertCreditNote({
      originalId,
      number: "0000000204",
      net: "80.00",
      vat: "16.00",
      gross: "96.00",
    });
    // 96 + 48 = 144 > 120
    await expect(
      insertCreditNote({
        originalId,
        number: "0000000205",
        net: "40.00",
        vat: "8.00",
        gross: "48.00",
      }),
    ).rejects.toThrow(/23P07|exceeds original/i);
    // single credit larger than the original also rejected
    const { id: other } = await insertIssuedInvoice({ number: "0000000206" });
    await expect(
      insertCreditNote({
        originalId: other,
        number: "0000000207",
        net: "200.00",
        vat: "40.00",
        gross: "240.00",
      }),
    ).rejects.toThrow(/23P07|exceeds original/i);
  });

  it("rejects credit that would make payments + credits exceed gross (23P07)", async () => {
    // original gross = 120.00; pay 96.00 → remaining creditable 24.00
    const { id: originalId } = await insertIssuedInvoice({ number: "0000000218" });
    const payId = createId();
    // eslint-disable-next-line no-restricted-syntax -- payment insert for credit-cap boundary
    await db.prisma.$executeRawUnsafe(`
      INSERT INTO payments (
        id, invoice_id, amount, method, paid_at, notes, created_by, created_at
      ) VALUES (
        '${payId}'::uuid, '${originalId}'::uuid, 96.00, 'BANK_TRANSFER',
        (NOW() AT TIME ZONE 'Europe/Sofia')::date, NULL,
        '${userId}'::uuid, NOW()
      )
    `);
    // Exact remaining (24.00) OK
    await insertCreditNote({
      originalId,
      number: "0000000219",
      net: "20.00",
      vat: "4.00",
      gross: "24.00",
    });
    // Another 24 would make payments 96 + credits 48 = 144 > 120
    await expect(
      insertCreditNote({
        originalId,
        number: "0000000220",
        net: "20.00",
        vat: "4.00",
        gross: "24.00",
      }),
    ).rejects.toThrow(/23P07|exceeds original/i);
  });

  it("partial credit leaves the original ISSUED", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000208" });
    await insertCreditNote({
      originalId: id,
      number: "0000000209",
      net: "50.00",
      vat: "10.00",
      gross: "60.00",
    });
    const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("ISSUED");
  });

  it("full-amount credit cancels the original (CANCELLED_BY_CREDIT_NOTE)", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000212" });
    await insertCreditNote({
      originalId: id,
      number: "0000000213",
      net: "100.00",
      vat: "20.00",
      gross: "120.00",
    });
    const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("CANCELLED_BY_CREDIT_NOTE");
  });

  it("cumulative credits reaching the full amount do NOT auto-cancel (only a single full credit does)", async () => {
    // Documented trigger behaviour: cancel requires NEW.gross = original.gross.
    const { id } = await insertIssuedInvoice({ number: "0000000214" });
    await insertCreditNote({
      originalId: id,
      number: "0000000215",
      net: "50.00",
      vat: "10.00",
      gross: "60.00",
    });
    await insertCreditNote({
      originalId: id,
      number: "0000000216",
      net: "50.00",
      vat: "10.00",
      gross: "60.00",
    });
    const row = await db.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("ISSUED");
  });

  it("allows ISSUED→CANCELLED_BY_CREDIT_NOTE only when a FULL-amount credit exists; otherwise 23P02", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000210" });
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- cancel without credit note
      db.prisma.$executeRawUnsafe(`
        UPDATE invoices SET status = 'CANCELLED_BY_CREDIT_NOTE' WHERE id = '${id}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);

    // Partial credit exists → manual cancel still rejected.
    await insertCreditNote({
      originalId: id,
      number: "0000000211",
      net: "50.00",
      vat: "10.00",
      gross: "60.00",
      reason: "частично",
    });
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- cancel with partial credit only
      db.prisma.$executeRawUnsafe(`
        UPDATE invoices SET status = 'CANCELLED_BY_CREDIT_NOTE' WHERE id = '${id}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);
    expect((await db.prisma.invoice.findUniqueOrThrow({ where: { id } })).status).toBe("ISSUED");

    // Full credit on a different invoice cancels automatically.
    const { id: fullId } = await insertIssuedInvoice({ number: "0000000217" });
    await insertCreditNote({
      originalId: fullId,
      number: "0000000218",
      net: "100.00",
      vat: "20.00",
      gross: "120.00",
      reason: "анулиране",
    });
    expect((await db.prisma.invoice.findUniqueOrThrow({ where: { id: fullId } })).status).toBe(
      "CANCELLED_BY_CREDIT_NOTE",
    );
  });

  describe("invoice_lines.vat_basis CHECK (0% basis optional on drafts)", () => {
    let draftId: string;

    beforeEach(async () => {
      draftId = createId();
      await db.prisma.invoice.create({
        data: {
          id: draftId,
          status: "DRAFT",
          documentType: "INVOICE",
          clientId,
          currency: "EUR",
          netAmount: 0,
          vatAmount: 0,
          grossAmount: 0,
          billingMonth: new Date("2026-09-01T00:00:00.000Z"),
          createdById: userId,
        },
      });
    });

    async function insertLine(lineNo: number, vatRate: string, vatBasis: string | null) {
      const basisSql = vatBasis === null ? "NULL" : `'${vatBasis}'`;
      // eslint-disable-next-line no-restricted-syntax -- exercise vat_basis CHECK directly
      await db.prisma.$executeRawUnsafe(`
        INSERT INTO invoice_lines (
          id, invoice_id, line_no, description, quantity, unit_price, vat_rate,
          line_total, vat_amount, vat_basis
        ) VALUES (
          '${createId()}'::uuid, '${draftId}'::uuid, ${lineNo}, 'L', 1.000, 10.00, ${vatRate},
          10.00, 0.00, ${basisSql}
        )
      `);
    }

    it("rejects a non-zero VAT rate that carries a vat_basis", async () => {
      await expect(insertLine(1, "20.00", "чл. 113, ал. 9 ЗДДС")).rejects.toThrow(
        /invoice_lines_vat_basis_chk|23514|check/i,
      );
    });

    it("rejects a 0% line with a too-short vat_basis", async () => {
      await expect(insertLine(1, "0.00", "ab")).rejects.toThrow(
        /invoice_lines_vat_basis_chk|23514|check/i,
      );
      await expect(insertLine(2, "0.00", "   ")).rejects.toThrow(
        /invoice_lines_vat_basis_chk|23514|check/i,
      );
    });

    it("allows a 0% line with NULL vat_basis (draft; API enforces at issue)", async () => {
      await insertLine(1, "0.00", null);
      const lines = await db.prisma.invoiceLine.findMany({ where: { invoiceId: draftId } });
      expect(lines).toHaveLength(1);
      expect(lines[0]!.vatBasis).toBeNull();
    });

    it("allows a 0% line with a proper vat_basis and a non-zero line with NULL", async () => {
      await insertLine(1, "0.00", "чл. 113, ал. 9 ЗДДС");
      await insertLine(2, "20.00", null);
      expect(await db.prisma.invoiceLine.count({ where: { invoiceId: draftId } })).toBe(2);
    });
  });

  describe("company_profile constraints", () => {
    it("is seeded with the 'default' row by resetDb/migration", async () => {
      const rows = await db.prisma.companyProfile.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.id).toBe("default");
    });

    it("rejects any id other than 'default' (CHECK 23514)", async () => {
      await expect(
        // eslint-disable-next-line no-restricted-syntax -- exercise singleton CHECK
        db.prisma.$executeRawUnsafe(`
          INSERT INTO company_profile (
            id, legal_name, eik, registered_address, mol, iban, bank_name, updated_by
          ) VALUES (
            'second', 'Фирма ЕООД', '175374414', 'София', 'Иван Иванов',
            'BG80BNBG96611020345678', 'Банка', '${userId}'::uuid
          )
        `),
      ).rejects.toThrow(/company_profile_id_default_chk|23514|check/i);
    });

    it.each([
      "legal_name",
      "eik",
      "registered_address",
      "mol",
      "iban",
      "bank_name",
      "updated_by",
    ])("rejects NULL %s (NOT NULL 23502)", async (column) => {
      await expect(
        // eslint-disable-next-line no-restricted-syntax -- exercise NOT NULL constraints
        db.prisma.$executeRawUnsafe(
          `UPDATE company_profile SET ${column} = NULL WHERE id = 'default'`,
        ),
      ).rejects.toThrow(/null value|not-null|23502/i);
    });

    it("rejects a too-short legal_name (CHECK) and a non-existent updated_by (FK)", async () => {
      await expect(
        // eslint-disable-next-line no-restricted-syntax -- exercise legal_name CHECK
        db.prisma.$executeRawUnsafe(
          `UPDATE company_profile SET legal_name = ' x ' WHERE id = 'default'`,
        ),
      ).rejects.toThrow(/company_profile_legal_name_chk|23514|check/i);
      await expect(
        // eslint-disable-next-line no-restricted-syntax -- exercise FK
        db.prisma.$executeRawUnsafe(
          `UPDATE company_profile SET updated_by = '${createId()}'::uuid WHERE id = 'default'`,
        ),
      ).rejects.toThrow(/foreign key|23503/i);
    });

    it("allows NULL vat_number and NULL logo_file_id", async () => {
      // eslint-disable-next-line no-restricted-syntax -- nullable columns
      await db.prisma.$executeRawUnsafe(
        `UPDATE company_profile SET vat_number = NULL, logo_file_id = NULL WHERE id = 'default'`,
      );
    });
  });

  it("allows email_sent_at / email_last_error updates on ISSUED; rejects notes change", async () => {
    const { id } = await insertIssuedInvoice({ number: "0000000220" });
    // eslint-disable-next-line no-restricted-syntax -- operational column update
    await db.prisma.$executeRawUnsafe(`
      UPDATE invoices SET email_sent_at = NOW() WHERE id = '${id}'::uuid
    `);
    // eslint-disable-next-line no-restricted-syntax -- operational column update
    await db.prisma.$executeRawUnsafe(`
      UPDATE invoices SET email_last_error = 'smtp fail' WHERE id = '${id}'::uuid
    `);
    await expect(
      // eslint-disable-next-line no-restricted-syntax -- financial/notes still immutable
      db.prisma.$executeRawUnsafe(`
        UPDATE invoices SET notes = 'hack' WHERE id = '${id}'::uuid
      `),
    ).rejects.toThrow(/23P02|immutable/i);
  });
});
