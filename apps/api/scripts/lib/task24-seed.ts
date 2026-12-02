/**
 * Task 24 fixtures (tag `__e2e_task24_v1__`). Shared by `seed-e2e-users.ts`
 * (Playwright) and `test/task24-defects.spec.ts` so the seed is exercised by CI.
 *
 * Idempotent: every row is found by tag / unique key before it is created.
 * Dates are relative to `today` (Sofia) so aging buckets stay stable.
 *
 *   aging      – 5 ISSUED invoices 9401–9405, one per bucket
 *                (not_due +10d, 0_30 −10d, 31_60 −45d, 61_90 −75d, 90_plus −120d),
 *                gross 120/240/360/480/600 EUR
 *   handover   – one 50.00 cash handover (reversal row cleared on every seed run)
 *   collision  – DRAFT batch invoice for (site, current month) + a free ACTIVE visit
 *   report     – visit with a product that has permit / antidote / ventilation /
 *                exposure filled in (service report PDF, D11)
 *   agreements – EXPIRING (+20d), RENEWED (+10d, must be excluded), far ACTIVE
 *   food       – due (−5d) and not-yet-due (+40d) schedules
 */
import {
  addCalendarDays,
  AgreementServiceType,
  AgreementStatus,
  createId,
  CURRENCY,
  DocumentType,
  EmployeeRoleOnVisit,
  formatInvoiceNumber,
  InvoiceStatus,
  ServiceType,
  todayInSofia,
  VisitStatus,
} from "@ddcrm/shared";
import type { PrismaClient } from "../../src/generated/prisma/client";

export const E2E_T24_TAG = "__e2e_task24_v1__";
export const T24_AREA_NAME = "Я Task24 E2E Район";
export const T24_CLIENT_EIK = "990002406";

export const T24_AGING_BUCKETS = [
  { bucket: "not_due", number: 9401, daysFromToday: 10, net: "100.00", vat: "20.00" },
  { bucket: "0_30", number: 9402, daysFromToday: -10, net: "200.00", vat: "40.00" },
  { bucket: "31_60", number: 9403, daysFromToday: -45, net: "300.00", vat: "60.00" },
  { bucket: "61_90", number: 9404, daysFromToday: -75, net: "400.00", vat: "80.00" },
  { bucket: "90_plus", number: 9405, daysFromToday: -120, net: "500.00", vat: "100.00" },
] as const;

export type Task24SeedInput = {
  officeUserId: string;
  fieldUserId: string;
  siteTypeId: string;
  /** Sofia calendar day; defaults to today. */
  today?: string;
};

export type Task24Fixtures = {
  today: string;
  areaId: string;
  clientId: string;
  batchSiteId: string;
  batchInvoiceId: string;
  batchBillingMonth: string;
  freeVisitId: string;
  reportSiteId: string;
  reportVisitId: string;
  productId: string;
  handoverId: string;
  aging: Record<string, { invoiceId: string; dueDate: string; gross: string }>;
  agreementExpiringId: string;
  agreementRenewedId: string;
  agreementFarId: string;
  foodDueId: string;
  foodNotDueId: string;
};

export const T24_PRODUCT = {
  name: "E2E T24 Препарат",
  permitNumber: "BG-T24-0042",
  antidote: "Витамин К1 (T24)",
  ventilationPeriod: "ПРОВЕТРЯВАНЕ-T24-4ч",
  exposurePeriod: "ЕКСПОЗИЦИЯ-T24-2ч",
} as const;

function dayDate(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

export async function seedTask24Fixtures(
  prisma: PrismaClient,
  input: Task24SeedInput,
): Promise<Task24Fixtures> {
  const today = input.today ?? todayInSofia(new Date());
  const monthStart = `${today.slice(0, 7)}-01`;

  // --- area / client / sites -------------------------------------------------
  let area = await prisma.area.findFirst({ where: { name: T24_AREA_NAME } });
  if (!area) {
    area = await prisma.area.create({
      data: { id: createId(), name: T24_AREA_NAME, isActive: true },
    });
  } else if (!area.isActive) {
    area = await prisma.area.update({ where: { id: area.id }, data: { isActive: true } });
  }

  const clientData = {
    kind: "COMPANY" as const,
    name: "E2E T24 Клиент",
    nameNormalized: "e2e t24 klient",
    eik: T24_CLIENT_EIK,
    vatNumber: null,
    registeredAddress: "гр. София, ул. Task24 1",
    legalRepresentative: "Иван Task24",
    email: `${T24_CLIENT_EIK}@e2e.local`,
    notifyByEmail: false,
    preferredPaymentMethod: "BANK_TRANSFER" as const,
    isActive: true,
    notes: E2E_T24_TAG,
  };
  const existingClient = await prisma.client.findFirst({ where: { eik: T24_CLIENT_EIK } });
  const client = existingClient
    ? await prisma.client.update({ where: { id: existingClient.id }, data: clientData })
    : await prisma.client.create({ data: { id: createId(), ...clientData } });

  async function ensureSite(name: string) {
    const found = await prisma.site.findFirst({ where: { notes: E2E_T24_TAG, name } });
    if (found) return found;
    return prisma.site.create({
      data: {
        id: createId(),
        clientId: client.id,
        areaId: area!.id,
        siteTypeId: input.siteTypeId,
        name,
        address: "ул. Task24 2, София",
        notes: E2E_T24_TAG,
        monitoringPointsCount: 0,
      },
    });
  }
  const batchSite = await ensureSite("E2E T24 Обект пакет");
  const reportSite = await ensureSite("E2E T24 Обект доклад");

  // --- aging invoices (D31) --------------------------------------------------
  const aging: Task24Fixtures["aging"] = {};
  for (const spec of T24_AGING_BUCKETS) {
    const number = formatInvoiceNumber(spec.number);
    const dueDate = addCalendarDays(today, spec.daysFromToday);
    const issuedDay = addCalendarDays(dueDate, -30);
    const gross = (Number(spec.net) + Number(spec.vat)).toFixed(2);
    let invoice = await prisma.invoice.findUnique({ where: { number } });
    if (!invoice) {
      invoice = await prisma.invoice.create({
        data: {
          id: createId(),
          number,
          status: InvoiceStatus.ISSUED,
          documentType: DocumentType.INVOICE,
          clientId: client.id,
          siteId: null,
          areaId: area.id,
          issuedAt: new Date(`${issuedDay}T10:00:00.000Z`),
          issuedById: input.officeUserId,
          clientLegalName: client.name,
          clientEik: client.eik ?? "",
          clientVatNumber: "",
          clientRegisteredAddress: client.registeredAddress ?? "",
          clientLegalRepresentative: client.legalRepresentative ?? "",
          clientEmail: client.email,
          currency: CURRENCY,
          netAmount: spec.net,
          vatAmount: spec.vat,
          grossAmount: gross,
          notes: E2E_T24_TAG,
          billingMonth: dayDate("2026-07-01"),
          dueDate: dayDate(dueDate),
          createdById: input.officeUserId,
        },
      });
      await prisma.invoiceLine.create({
        data: {
          id: createId(),
          invoiceId: invoice.id,
          lineNo: 1,
          description: `E2E T24 aging ${spec.bucket}`,
          quantity: "1.000",
          unitPrice: spec.net,
          vatRate: "20.00",
          lineTotal: spec.net,
          vatAmount: spec.vat,
        },
      });
    }
    aging[spec.bucket] = { invoiceId: invoice.id, dueDate, gross };
  }

  // --- cash handover for reversal (D27) -------------------------------------
  let handover = await prisma.cashHandover.findFirst({ where: { notes: E2E_T24_TAG } });
  if (!handover) {
    handover = await prisma.cashHandover.create({
      data: {
        id: createId(),
        employeeId: input.fieldUserId,
        amount: "50.00",
        handedOverAt: dayDate(today),
        receivedByUserId: input.officeUserId,
        notes: E2E_T24_TAG,
        createdById: input.officeUserId,
      },
    });
  }
  // The handover row is immutable; the reversal table is not — clear it so the
  // reverse flow is repeatable on every seed run.
  await prisma.cashHandoverReversal.deleteMany({ where: { handoverId: handover.id } });

  // --- batch + visit collision (parking lot 1) ------------------------------
  // Stale tagged drafts from earlier runs are removed (lines/links first).
  const staleDrafts = await prisma.invoice.findMany({
    where: { status: InvoiceStatus.DRAFT, siteId: batchSite.id },
    select: { id: true },
  });
  if (staleDrafts.length > 0) {
    const ids = staleDrafts.map((d) => d.id);
    await prisma.invoiceVisit.deleteMany({ where: { invoiceId: { in: ids } } });
    await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: ids } } });
    await prisma.invoice.deleteMany({ where: { id: { in: ids } } });
  }
  let batchInvoice = await prisma.invoice.findFirst({
    where: {
      siteId: batchSite.id,
      billingMonth: dayDate(monthStart),
      documentType: DocumentType.INVOICE,
    },
  });
  if (!batchInvoice) {
    batchInvoice = await prisma.invoice.create({
      data: {
        id: createId(),
        status: InvoiceStatus.DRAFT,
        documentType: DocumentType.INVOICE,
        clientId: client.id,
        siteId: batchSite.id,
        areaId: area.id,
        currency: CURRENCY,
        netAmount: "0.00",
        vatAmount: "0.00",
        grossAmount: "0.00",
        notes: E2E_T24_TAG,
        billingMonth: dayDate(monthStart),
        createdById: input.officeUserId,
      },
    });
  }

  async function ensureVisit(siteId: string, date: string, note: string) {
    const found = await prisma.visit.findFirst({
      where: { siteId, notes: note, visitDate: dayDate(date) },
    });
    if (found) return found;
    return prisma.visit.create({
      data: {
        id: createId(),
        siteId,
        visitDate: dayDate(date),
        treatmentType: ServiceType.INSECT_CONTROL,
        chargedAmount: "50.00",
        rateIncludesVat: true,
        status: VisitStatus.ACTIVE,
        notes: note,
        createdById: input.fieldUserId,
        clientMutationId: createId(),
        employees: {
          create: {
            id: createId(),
            userId: input.fieldUserId,
            roleOnVisit: EmployeeRoleOnVisit.LEAD,
          },
        },
      },
    });
  }
  const freeVisit = await ensureVisit(batchSite.id, today, E2E_T24_TAG);

  // --- service report product fields (D11) ----------------------------------
  let product = await prisma.product.findFirst({ where: { name: T24_PRODUCT.name } });
  if (!product) {
    product = await prisma.product.create({
      data: {
        id: createId(),
        name: T24_PRODUCT.name,
        activeSubstances: ["циперметрин"],
        formulation: "LIQUID",
        permitNumber: T24_PRODUCT.permitNumber,
        antidote: T24_PRODUCT.antidote,
        ventilationPeriod: T24_PRODUCT.ventilationPeriod,
        exposurePeriod: T24_PRODUCT.exposurePeriod,
        recommendations: "Не влизайте в помещението",
        createdById: input.officeUserId,
      },
    });
  }
  const reportVisit = await ensureVisit(reportSite.id, addCalendarDays(today, -1), E2E_T24_TAG);
  const link = await prisma.visitProduct.findFirst({
    where: { visitId: reportVisit.id, productId: product.id },
  });
  if (!link) {
    await prisma.visitProduct.create({
      data: {
        id: createId(),
        visitId: reportVisit.id,
        productId: product.id,
        quantity: "2.000",
        unit: "L",
        createdById: input.officeUserId,
      },
    });
  }

  // --- agreements (D30) ------------------------------------------------------
  async function ensureAgreement(
    key: string,
    expiresAt: string,
    status: AgreementStatus,
  ): Promise<string> {
    const notes = `${E2E_T24_TAG}:${key}`;
    const found = await prisma.agreement.findFirst({ where: { notes } });
    if (found) {
      // Keep calendar status deterministic across re-seeds (D30).
      await prisma.agreement.update({
        where: { id: found.id },
        data: {
          expiresAt: dayDate(expiresAt),
          status,
          clientId: client.id,
          siteId: reportSite.id,
        },
      });
      return found.id;
    }
    const created = await prisma.agreement.create({
      data: {
        id: createId(),
        clientId: client.id,
        siteId: reportSite.id,
        serviceType: AgreementServiceType.SMS,
        signedAt: dayDate(addCalendarDays(expiresAt, -365)),
        expiresAt: dayDate(expiresAt),
        contractValue: "100.00",
        status,
        notes,
        createdById: input.officeUserId,
      },
    });
    return created.id;
  }
  const agreementExpiringId = await ensureAgreement(
    "expiring",
    addCalendarDays(today, 20),
    AgreementStatus.ACTIVE,
  );
  const agreementRenewedId = await ensureAgreement(
    "renewed",
    addCalendarDays(today, 10),
    AgreementStatus.RENEWED,
  );
  const agreementFarId = await ensureAgreement(
    "far",
    addCalendarDays(today, 200),
    AgreementStatus.ACTIVE,
  );

  // --- food schedules (D30) --------------------------------------------------
  // One ACTIVE schedule per (site, service_type) → different service types.
  async function ensureFood(
    key: string,
    nextDueAt: string,
    serviceType: ServiceType,
  ): Promise<string> {
    const notes = `${E2E_T24_TAG}:${key}`;
    const found = await prisma.foodSamplingSchedule.findFirst({ where: { notes } });
    if (found) return found.id;
    const created = await prisma.foodSamplingSchedule.create({
      data: {
        id: createId(),
        siteId: reportSite.id,
        serviceType,
        cadenceMonths: 3,
        nextDueAt: dayDate(nextDueAt),
        active: true,
        notes,
        createdById: input.officeUserId,
      },
    });
    return created.id;
  }
  const foodDueId = await ensureFood("due", addCalendarDays(today, -5), ServiceType.DISINFECTION);
  const foodNotDueId = await ensureFood("not-due", addCalendarDays(today, 40), ServiceType.INSECT_CONTROL);

  return {
    today,
    areaId: area.id,
    clientId: client.id,
    batchSiteId: batchSite.id,
    batchInvoiceId: batchInvoice.id,
    batchBillingMonth: monthStart,
    freeVisitId: freeVisit.id,
    reportSiteId: reportSite.id,
    reportVisitId: reportVisit.id,
    productId: product.id,
    handoverId: handover.id,
    aging,
    agreementExpiringId,
    agreementRenewedId,
    agreementFarId,
    foodDueId,
    foodNotDueId,
  };
}
