/**
 * Ensures Playwright e2e users and areas exist. Safe to re-run.
 *
 *   pnpm --filter @ddcrm/api exec tsx scripts/seed-e2e-users.ts
 *
 * Areas:
 *   A «Център», B «Изток», C «Запад»
 *
 * Users:
 *   admin@e2e.local / E2eAdminPass1!   (ADMIN)
 *   office@e2e.local / E2eOfficePass1! (OFFICE)
 *   field@e2e.local / E2eFieldPass1!   (FIELD — areas A + B)
 *   field2@e2e.local / E2eField2Pass1! (FIELD — area C)
 */
import {
  addCalendarMonths,
  AgreementServiceType,
  AgreementStatus,
  buildLineAmounts,
  createId,
  CURRENCY,
  DocumentType,
  EmployeeRoleOnVisit,
  formatInvoiceNumber,
  InvoiceStatus,
  NotificationKind,
  NotificationPriority,
  NotificationRecipientType,
  Role,
  ServiceType,
  SubscriptionFrequency,
  todayInSofia,
  VisitStatus,
} from "@ddcrm/shared";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "../src/auth/password";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { PrismaClient } from "../src/generated/prisma/client";
import { upsertRealCompanyProfile } from "./lib/company-profile-seed";
import { seedTask24Fixtures } from "./lib/task24-seed";
import { seedTask25Fixtures } from "./lib/task25-seed";

const AREAS = [
  { key: "A", name: "Център" },
  { key: "B", name: "Изток" },
  { key: "C", name: "Запад" },
] as const;

const USERS = [
  {
    email: "admin@e2e.local",
    name: "E2E Admin",
    role: Role.ADMIN,
    password: "E2eAdminPass1!",
    areaKeys: [] as string[],
  },
  {
    email: "office@e2e.local",
    name: "E2E Office",
    role: Role.OFFICE,
    password: "E2eOfficePass1!",
    areaKeys: [] as string[],
  },
  {
    email: "field@e2e.local",
    name: "E2E Field",
    role: Role.FIELD,
    password: "E2eFieldPass1!",
    areaKeys: ["A", "B"],
  },
  {
    email: "field2@e2e.local",
    name: "E2E Field Two",
    role: Role.FIELD,
    password: "E2eField2Pass1!",
    areaKeys: ["C"],
  },
] as const;

async function main(): Promise<void> {
  loadEnvFiles();
  const env = parseEnv();
  const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  try {
    const areaIdByKey = new Map<string, string>();
    for (const area of AREAS) {
      const existing = await prisma.area.findFirst({
        where: { name: { equals: area.name, mode: "insensitive" } },
      });
      if (existing) {
        await prisma.area.update({
          where: { id: existing.id },
          data: { isActive: true, name: area.name },
        });
        areaIdByKey.set(area.key, existing.id);
        console.log(`reset area ${area.name} (exists)`);
        continue;
      }
      const id = createId();
      await prisma.area.create({
        data: { id, name: area.name, isActive: true },
      });
      areaIdByKey.set(area.key, id);
      console.log(`created area ${area.name}`);
    }

    for (const user of USERS) {
      const areaIds = user.areaKeys.map((key) => areaIdByKey.get(key)!);
      const existing = await prisma.user.findUnique({ where: { email: user.email } });
      if (existing) {
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: null,
            isActive: true,
            mustChangePassword: false,
            role: user.role,
            name: user.name,
          },
        });
        const current = await prisma.userArea.findMany({
          where: { userId: existing.id },
        });
        const currentSet = new Set(current.map((c) => c.areaId));
        const nextSet = new Set(areaIds);
        for (const row of current) {
          if (!nextSet.has(row.areaId)) {
            await prisma.userArea.delete({ where: { id: row.id } });
          }
        }
        for (const areaId of areaIds) {
          if (!currentSet.has(areaId)) {
            await prisma.userArea.create({
              data: { id: createId(), userId: existing.id, areaId },
            });
          }
        }
        console.log(`reset ${user.email} (exists)`);
        continue;
      }
      const id = createId();
      await prisma.user.create({
        data: {
          id,
          email: user.email,
          name: user.name,
          role: user.role,
          passwordHash: await hashPassword(user.password),
          mustChangePassword: false,
          passwordChangedAt: new Date(),
        },
      });
      for (const areaId of areaIds) {
        await prisma.userArea.create({
          data: { id: createId(), userId: id, areaId },
        });
      }
      console.log(`created ${user.email} (${user.role})`);
    }

    // Task 22: realistic company profile so invoice issue works in Playwright
    // (the migration placeholder would return 422 COMPANY_PROFILE_NOT_SET).
    await upsertRealCompanyProfile(prisma, "admin@e2e.local");

    // Fresh CI DBs have no clients until Task 23/24 below. Early fixtures
    // (sites, month tiles, invoice 0000000100) must not wait on those — otherwise
    // globalSetup skips them and desktop Playwright fails before any re-seed.
    const E2E_BOOTSTRAP_CLIENT_TAG = "__e2e_bootstrap_client_v1__";
    const E2E_BOOTSTRAP_EIK = "990000100";
    {
      const existingBootstrap = await prisma.client.findFirst({
        where: {
          OR: [{ eik: E2E_BOOTSTRAP_EIK }, { notes: E2E_BOOTSTRAP_CLIENT_TAG }],
        },
      });
      if (!existingBootstrap) {
        await prisma.client.create({
          data: {
            id: createId(),
            kind: "COMPANY",
            name: "E2E Seed Клиент",
            nameNormalized: "e2e seed klient",
            eik: E2E_BOOTSTRAP_EIK,
            vatNumber: null,
            registeredAddress: "гр. София, ул. Seed 1",
            legalRepresentative: "E2E Seed",
            email: "seed@e2e.local",
            notifyByEmail: false,
            preferredPaymentMethod: "BANK_TRANSFER",
            isActive: true,
            notes: E2E_BOOTSTRAP_CLIENT_TAG,
          },
        });
        console.log("created e2e bootstrap client");
      }
    }

    // Small fixed set of sites for Playwright (idempotent by notes tag).
    // Prefer the bootstrap client so Task 23/24 clients never receive generic
    // «E2E Обект N» rows (D28 asserts T24 site labels only).
    const E2E_SITES_TAG = "__e2e_sites_v1__";
    const siteCount = await prisma.site.count({ where: { notes: E2E_SITES_TAG } });
    if (siteCount === 0) {
      const types = await prisma.siteType.findMany({ take: 3 });
      const bootstrap = await prisma.client.findFirst({
        where: { notes: E2E_BOOTSTRAP_CLIENT_TAG },
      });
      const clients = bootstrap
        ? [bootstrap]
        : await prisma.client.findMany({ take: 3, orderBy: { name: "asc" } });
      if (types.length > 0 && clients.length > 0) {
        const areaList = [...areaIdByKey.values()];
        for (let i = 0; i < Math.min(6, clients.length * 2); i++) {
          await prisma.site.create({
            data: {
              id: createId(),
              clientId: clients[i % clients.length]!.id,
              areaId: areaList[i % areaList.length]!,
              siteTypeId: types[i % types.length]!.id,
              name: `E2E Обект ${i + 1}`,
              address: `ул. Е2Е ${i + 1}, София`,
              latitude: 42.69 + i * 0.01,
              longitude: 23.32 + i * 0.01,
              notes: E2E_SITES_TAG,
            },
          });
        }
        console.log("seeded e2e sites");
      } else {
        console.log("skip e2e sites (need clients + site types)");
      }
    }

    const E2E_SUB_TAG = "__e2e_subscriptions_v1__";
    const subCount = await prisma.subscription.count({ where: { notes: E2E_SUB_TAG } });
    if (subCount === 0) {
      const e2eSites = await prisma.site.findMany({
        where: { notes: E2E_SITES_TAG },
        take: 2,
        orderBy: { name: "asc" },
      });
      if (e2eSites.length >= 1) {
        await prisma.subscription.create({
          data: {
            id: createId(),
            siteId: e2eSites[0]!.id,
            services: [ServiceType.INSECT_CONTROL, ServiceType.RODENT_CONTROL],
            frequency: SubscriptionFrequency.MONTHLY,
            rate: 80,
            rateIncludesVat: true,
            startDate: new Date("2025-01-01T00:00:00.000Z"),
            endDate: null,
            notes: E2E_SUB_TAG,
          },
        });
      }
      if (e2eSites.length >= 2) {
        await prisma.subscription.create({
          data: {
            id: createId(),
            siteId: e2eSites[1]!.id,
            services: [ServiceType.DISINFECTION],
            frequency: SubscriptionFrequency.QUARTERLY,
            rate: 120,
            rateIncludesVat: false,
            startDate: new Date("2024-06-01T00:00:00.000Z"),
            endDate: new Date("2025-05-31T00:00:00.000Z"),
            notes: E2E_SUB_TAG,
          },
        });
        await prisma.subscription.create({
          data: {
            id: createId(),
            siteId: e2eSites[1]!.id,
            services: [ServiceType.DISINFECTION],
            frequency: SubscriptionFrequency.ON_DEMAND,
            rate: 90,
            rateIncludesVat: false,
            startDate: new Date("2025-06-01T00:00:00.000Z"),
            endDate: null,
            notes: E2E_SUB_TAG,
          },
        });
      }
      console.log("seeded e2e subscriptions");
    }

    // 3 visits on one in-scope site for FIELD (area A/B) and 1 on out-of-scope (area C).
    const E2E_VISIT_TAG = "__e2e_visits_v1__";
    const visitCount = await prisma.visit.count({ where: { notes: E2E_VISIT_TAG } });
    if (visitCount === 0) {
      const field = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
      const office = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
      const areaA = areaIdByKey.get("A")!;
      const areaC = areaIdByKey.get("C")!;
      const inScope = await prisma.site.findFirst({
        where: { notes: E2E_SITES_TAG, areaId: areaA },
        include: { subscriptions: true },
      });
      const outScope = await prisma.site.findFirst({
        where: { notes: E2E_SITES_TAG, areaId: areaC },
      });
      const actor = field ?? office;
      if (actor && inScope) {
        const sub = inScope.subscriptions[0] ?? null;
        for (let i = 0; i < 3; i++) {
          const visitId = createId();
          // Stagger within the last months (Sofia-safe calendar dates).
          const visitDate = new Date(Date.UTC(2026, 8 + i, 5)); // Sep/Oct/Nov 2026
          // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx / constraint tests
          await prisma.$transaction(async (tx) => {
            await tx.visit.create({
              data: {
                id: visitId,
                siteId: inScope.id,
                visitDate,
                treatmentType: ServiceType.INSECT_CONTROL,
                chargedAmount: sub ? Number(sub.rate) : 75,
                rateIncludesVat: sub?.rateIncludesVat ?? false,
                subscriptionId: sub?.id ?? null,
                notes: E2E_VISIT_TAG,
                status: i === 2 ? VisitStatus.CANCELLED : VisitStatus.ACTIVE,
                cancelledAt: i === 2 ? new Date() : null,
                cancelledById: i === 2 ? actor.id : null,
                cancelReason: i === 2 ? "Е2Е анулирано" : null,
                createdById: actor.id,
                clientMutationId: createId(),
              },
            });
            await tx.visitEmployee.create({
              data: {
                id: createId(),
                visitId,
                userId: actor.id,
                roleOnVisit: EmployeeRoleOnVisit.LEAD,
              },
            });
          });
        }
      }
      if (actor && outScope) {
        const visitId = createId();
        // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx / constraint tests
        await prisma.$transaction(async (tx) => {
          await tx.visit.create({
            data: {
              id: visitId,
              siteId: outScope.id,
              visitDate: new Date("2026-10-01T00:00:00.000Z"),
              treatmentType: ServiceType.RODENT_CONTROL,
              chargedAmount: 99,
              rateIncludesVat: false,
              subscriptionId: null,
              notes: E2E_VISIT_TAG,
              status: VisitStatus.ACTIVE,
              createdById: actor.id,
              clientMutationId: createId(),
            },
          });
          await tx.visitEmployee.create({
            data: {
              id: createId(),
              visitId,
              userId: actor.id,
              roleOnVisit: EmployeeRoleOnVisit.LEAD,
            },
          });
        });
      }
      console.log("seeded e2e visits");
    }

    // Dedicated «Този месец» dataset for fixed month 2026-11 (Playwright).
    const E2E_MONTH_TAG = "__e2e_month_v1__";
    const monthSiteCount = await prisma.site.count({ where: { notes: E2E_MONTH_TAG } });
    if (monthSiteCount === 0) {
      const types = await prisma.siteType.findMany({ take: 1 });
      const monthClient =
        (await prisma.client.findFirst({ where: { notes: E2E_BOOTSTRAP_CLIENT_TAG } })) ??
        (await prisma.client.findFirst({ orderBy: { name: "asc" } }));
      const field = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
      const areaA = areaIdByKey.get("A");
      if (types[0] && monthClient && field && areaA) {
        const clients = [monthClient];
        const specs = [
          { name: "E2E Месец Обслужен", kind: "serviced" as const },
          { name: "E2E Месец Предстоящ", kind: "upcoming" as const },
          { name: "E2E Месец Просрочен", kind: "overdue" as const },
        ];
        for (const spec of specs) {
          const siteId = createId();
          await prisma.site.create({
            data: {
              id: siteId,
              clientId: clients[0].id,
              areaId: areaA,
              siteTypeId: types[0].id,
              name: spec.name,
              address: `ул. Месец ${spec.kind}, София`,
              latitude: 42.7,
              longitude: 23.33,
              notes: E2E_MONTH_TAG,
            },
          });
          const frequency =
            spec.kind === "overdue"
              ? SubscriptionFrequency.QUARTERLY
              : SubscriptionFrequency.MONTHLY;
          await prisma.subscription.create({
            data: {
              id: createId(),
              siteId,
              services: [ServiceType.INSECT_CONTROL],
              frequency,
              rate: 70,
              rateIncludesVat: true,
              startDate: new Date("2026-01-01T00:00:00.000Z"),
              endDate: null,
              notes: E2E_MONTH_TAG,
            },
          });
          if (spec.kind === "serviced") {
            const visitId = createId();
            // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx / constraint tests
            await prisma.$transaction(async (tx) => {
              await tx.visit.create({
                data: {
                  id: visitId,
                  siteId,
                  visitDate: new Date("2026-11-10T00:00:00.000Z"),
                  treatmentType: ServiceType.INSECT_CONTROL,
                  chargedAmount: 70,
                  rateIncludesVat: true,
                  notes: E2E_MONTH_TAG,
                  status: VisitStatus.ACTIVE,
                  createdById: field.id,
                  clientMutationId: createId(),
                },
              });
              await tx.visitEmployee.create({
                data: {
                  id: createId(),
                  visitId,
                  userId: field.id,
                  roleOnVisit: EmployeeRoleOnVisit.LEAD,
                },
              });
            });
          } else if (spec.kind === "upcoming") {
            const visitId = createId();
            // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx / constraint tests
            await prisma.$transaction(async (tx) => {
              await tx.visit.create({
                data: {
                  id: visitId,
                  siteId,
                  visitDate: new Date("2026-10-12T00:00:00.000Z"),
                  treatmentType: ServiceType.INSECT_CONTROL,
                  chargedAmount: 70,
                  rateIncludesVat: true,
                  notes: E2E_MONTH_TAG,
                  status: VisitStatus.ACTIVE,
                  createdById: field.id,
                  clientMutationId: createId(),
                },
              });
              await tx.visitEmployee.create({
                data: {
                  id: createId(),
                  visitId,
                  userId: field.id,
                  roleOnVisit: EmployeeRoleOnVisit.LEAD,
                },
              });
            });
          } else {
            // overdue: quarterly, last visit June → due Sep → Nov overdue by 2
            const visitId = createId();
            // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx / constraint tests
            await prisma.$transaction(async (tx) => {
              await tx.visit.create({
                data: {
                  id: visitId,
                  siteId,
                  visitDate: new Date("2026-06-08T00:00:00.000Z"),
                  treatmentType: ServiceType.INSECT_CONTROL,
                  chargedAmount: 70,
                  rateIncludesVat: true,
                  notes: E2E_MONTH_TAG,
                  status: VisitStatus.ACTIVE,
                  createdById: field.id,
                  clientMutationId: createId(),
                },
              });
              await tx.visitEmployee.create({
                data: {
                  id: createId(),
                  visitId,
                  userId: field.id,
                  roleOnVisit: EmployeeRoleOnVisit.LEAD,
                },
              });
            });
          }
        }
        console.log("seeded e2e month sites (2026-11)");
      } else {
        console.log("skip e2e month sites (need clients/types/field)");
      }
    }

    // Two issued invoices 0000000001 / 0000000002 (idempotent). Dedicated visits
    // so Playwright can still pick un-invoiced ACTIVE visits for create+issue.
    const E2E_INV_TAG = "__e2e_invoices_v1__";
    const e2eInvCount = await prisma.invoice.count({ where: { notes: E2E_INV_TAG } });
    if (e2eInvCount === 0) {
      const office = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
      const client = await prisma.client.findFirst({ orderBy: { name: "asc" } });
      const areaA = areaIdByKey.get("A");
      const siteType = await prisma.siteType.findFirst();
      if (office && client && areaA && siteType) {
        const siteId = createId();
        await prisma.site.create({
          data: {
            id: siteId,
            clientId: client.id,
            areaId: areaA,
            siteTypeId: siteType.id,
            name: "E2E Фактура Обект",
            address: "ул. Фактура 1, София",
            notes: E2E_INV_TAG,
          },
        });

        async function makeVisit(day: string): Promise<string> {
          const visitId = createId();
          // eslint-disable-next-line no-restricted-syntax -- intentional: visit+employees same tx
          await prisma.$transaction(async (tx) => {
            await tx.visit.create({
              data: {
                id: visitId,
                siteId,
                visitDate: new Date(`${day}T00:00:00.000Z`),
                treatmentType: ServiceType.INSECT_CONTROL,
                chargedAmount: 80,
                rateIncludesVat: true,
                notes: E2E_INV_TAG,
                status: VisitStatus.ACTIVE,
                createdById: office!.id,
                clientMutationId: createId(),
              },
            });
            await tx.visitEmployee.create({
              data: {
                id: createId(),
                visitId,
                userId: office!.id,
                roleOnVisit: EmployeeRoleOnVisit.LEAD,
              },
            });
          });
          return visitId;
        }

        const visit1 = await makeVisit("2026-09-01");
        const visit2 = await makeVisit("2026-09-02");

        const line = {
          description: "E2E фактурирана услуга",
          quantity: "1.000",
          unitPrice: "80.00",
          vatRate: "20.00",
        };
        const amounts = buildLineAmounts(line);

        for (const [n, visitId] of [
          [1, visit1],
          [2, visit2],
        ] as const) {
          const number = formatInvoiceNumber(n);
          const existingNumber = await prisma.invoice.findUnique({ where: { number } });
          if (existingNumber) {
            console.log(`skip e2e invoice ${number} (number taken)`);
            continue;
          }
          const invoiceId = createId();
          await prisma.invoice.create({
            data: {
              id: invoiceId,
              number,
              status: InvoiceStatus.ISSUED,
              documentType: DocumentType.INVOICE,
              clientId: client.id,
              issuedAt: new Date(),
              issuedById: office.id,
              clientLegalName: client.name,
              clientEik: client.eik ?? "",
              clientVatNumber: client.vatNumber ?? "",
              clientRegisteredAddress: client.registeredAddress ?? "",
              clientLegalRepresentative: client.legalRepresentative ?? "",
              clientEmail: client.email,
              clientPhone: client.phone,
              currency: CURRENCY,
              netAmount: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
              grossAmount: (Number(amounts.lineTotal) + Number(amounts.vatAmount)).toFixed(2),
              notes: E2E_INV_TAG,
              billingMonth: new Date("2026-09-01T00:00:00.000Z"),
              // invoices_due_date_chk: non-DRAFT rows need a due date (fresh DBs).
              dueDate: new Date(`${todayInSofia(new Date(Date.now() + 30 * 86_400_000))}T00:00:00.000Z`),
              createdById: office.id,
            },
          });
          await prisma.invoiceLine.create({
            data: {
              id: createId(),
              invoiceId,
              lineNo: 1,
              description: line.description,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              vatRate: line.vatRate,
              lineTotal: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
            },
          });
          await prisma.invoiceVisit.create({
            data: { id: createId(), invoiceId, visitId },
          });
        }

        const counter = await prisma.invoiceCounter.findUniqueOrThrow({
          where: { id: "default" },
        });
        if (counter.nextValue < 3) {
          await prisma.invoiceCounter.update({
            where: { id: "default" },
            data: { nextValue: 3 },
          });
        }
        console.log("seeded e2e invoices 0000000001–0000000002");
      } else {
        console.log("skip e2e invoices (need office/client/area/type)");
      }
    }

    // Task 16: deterministic invoice 0000000100 left ISSUED so Playwright can
    // issue credit note 0000000101. Reset between suite runs (test DB only).
    const E2E_DOC_TAG = "__e2e_invoice_docs_v1__";
    const number100 = formatInvoiceNumber(100);
    const office = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
    const client =
      (await prisma.client.findFirst({ where: { notes: E2E_BOOTSTRAP_CLIENT_TAG } })) ??
      (await prisma.client.findFirst({ orderBy: { name: "asc" } }));
    if (office && client) {
      const amounts = buildLineAmounts({
        description: "E2E документна услуга",
        quantity: "1.000",
        unitPrice: "100.00",
        vatRate: "20.00",
      });
      // eslint-disable-next-line no-restricted-syntax -- e2e reset of immutable docs
      await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS trg_invoices_reject_issued_mutation ON invoices;
        DROP TRIGGER IF EXISTS trg_invoice_lines_reject_issued_mutation ON invoice_lines;
        DROP TRIGGER IF EXISTS trg_invoices_after_insert_credit_note ON invoices;
        DROP TRIGGER IF EXISTS trg_invoices_credit_note_cumulative_guard ON invoices;
        DROP TRIGGER IF EXISTS trg_payments_guard ON payments;
        DROP TRIGGER IF EXISTS trg_cash_handovers_reject_mutation ON cash_handovers;
      `);
      try {
        // Wipe numbers >= 101 so counter can return to 101 without unique collisions
        // (e2e-only; keeps 0000000100/0101 deterministic across Playwright ×3).
        // eslint-disable-next-line no-restricted-syntax -- e2e wipe high numbers
        await prisma.$executeRawUnsafe(`
          DELETE FROM email_events
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM invoice_pay_tokens
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM payment_links
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM payments
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM invoice_visit
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM invoice_lines
          WHERE invoice_id IN (
            SELECT id FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101
          );
          DELETE FROM invoices WHERE number IS NOT NULL AND number::bigint >= 101;
        `);
        let original = await prisma.invoice.findUnique({ where: { number: number100 } });
        if (original) {
          // eslint-disable-next-line no-restricted-syntax -- e2e status reset
          await prisma.$executeRawUnsafe(`
            DELETE FROM email_events WHERE invoice_id = '${original.id}'::uuid;
            UPDATE invoices
            SET status = 'ISSUED',
                email_sent_at = NULL,
                email_last_error = NULL,
                due_date = COALESCE(due_date, (issued_at AT TIME ZONE 'Europe/Sofia')::date + 30),
                updated_at = NOW()
            WHERE id = '${original.id}'::uuid
          `);
        } else {
          const originalId = createId();
          await prisma.invoice.create({
            data: {
              id: originalId,
              number: number100,
              status: InvoiceStatus.ISSUED,
              documentType: DocumentType.INVOICE,
              clientId: client.id,
              issuedAt: new Date("2026-10-01T10:00:00.000Z"),
              issuedById: office.id,
              clientLegalName: client.name,
              clientEik: client.eik ?? "",
              clientVatNumber: client.vatNumber ?? "",
              clientRegisteredAddress: client.registeredAddress ?? "",
              clientLegalRepresentative: client.legalRepresentative ?? "",
              clientEmail: client.email ?? "office@e2e.local",
              clientPhone: client.phone,
              currency: CURRENCY,
              netAmount: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
              grossAmount: (Number(amounts.lineTotal) + Number(amounts.vatAmount)).toFixed(2),
              notes: E2E_DOC_TAG,
              billingMonth: new Date("2026-10-01T00:00:00.000Z"),
              dueDate: new Date("2026-10-31T00:00:00.000Z"),
              createdById: office.id,
            },
          });
          await prisma.invoiceLine.create({
            data: {
              id: createId(),
              invoiceId: originalId,
              lineNo: 1,
              description: "E2E документна услуга",
              quantity: "1.000",
              unitPrice: "100.00",
              vatRate: "20.00",
              lineTotal: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
            },
          });
          original = await prisma.invoice.findUniqueOrThrow({ where: { id: originalId } });
        }
        await prisma.invoiceCounter.update({
          where: { id: "default" },
          data: { nextValue: 101 },
        });
        console.log("seeded/reset e2e invoice doc 0000000100 (credit 0000000101 reserved)");

        // Task 17: deterministic payment invoices 0000009000/9001/9002
        // (high band so Task 16 credit 0101 + sequential allocate never collide with 0200)
        async function upsertPayInvoice(
          n: number,
          opts: { dueDate: string; paidAmount?: string; clientEmail?: string | null },
        ) {
          // Narrowing from the enclosing `if (office && client)` is lost in this closure.
          if (!office || !client) throw new Error("e2e seed: office/client missing");
          const number = formatInvoiceNumber(n);
          const existing = await prisma.invoice.findUnique({ where: { number } });
          const gross = (
            Number(amounts.lineTotal) + Number(amounts.vatAmount)
          ).toFixed(2);
          let invId = existing?.id;
          if (!existing) {
            invId = createId();
            await prisma.invoice.create({
              data: {
                id: invId,
                number,
                status: InvoiceStatus.ISSUED,
                documentType: DocumentType.INVOICE,
                clientId: client.id,
                issuedAt: new Date("2026-09-01T10:00:00.000Z"),
                issuedById: office.id,
                clientLegalName: client.name,
                clientEik: client.eik ?? "",
                clientVatNumber: client.vatNumber ?? "",
                clientRegisteredAddress: client.registeredAddress ?? "",
                clientLegalRepresentative: client.legalRepresentative ?? "",
                clientEmail:
                  opts.clientEmail === null
                    ? null
                    : (opts.clientEmail ?? client.email ?? "office@e2e.local"),
                clientPhone: client.phone,
                currency: CURRENCY,
                netAmount: amounts.lineTotal,
                vatAmount: amounts.vatAmount,
                grossAmount: gross,
                notes: "__e2e_payments_v1__",
                billingMonth: new Date("2026-09-01T00:00:00.000Z"),
                dueDate: new Date(`${opts.dueDate}T00:00:00.000Z`),
                createdById: office.id,
              },
            });
            await prisma.invoiceLine.create({
              data: {
                id: createId(),
                invoiceId: invId!,
                lineNo: 1,
                description: "E2E плащане",
                quantity: "1.000",
                unitPrice: "100.00",
                vatRate: "20.00",
                lineTotal: amounts.lineTotal,
                vatAmount: amounts.vatAmount,
              },
            });
          } else {
            // eslint-disable-next-line no-restricted-syntax -- e2e reset payments
            await prisma.$executeRawUnsafe(`
              DELETE FROM payment_links WHERE invoice_id = '${existing.id}'::uuid;
              DELETE FROM payments WHERE invoice_id = '${existing.id}'::uuid;
              UPDATE invoices SET due_date = DATE '${opts.dueDate}'
              WHERE id = '${existing.id}'::uuid;
            `);
          }
          if (opts.paidAmount && invId) {
            await prisma.payment.create({
              data: {
                id: createId(),
                invoiceId: invId,
                amount: opts.paidAmount,
                method: "BANK_TRANSFER",
                paidAt: new Date("2026-09-15T00:00:00.000Z"),
                createdById: office.id,
              },
            });
          }
        }
        await upsertPayInvoice(9000, { dueDate: "2026-12-31", paidAmount: "40.00" });
        await upsertPayInvoice(9001, { dueDate: "2020-01-01" }); // overdue unpaid
        await upsertPayInvoice(9002, { dueDate: "2026-12-31", paidAmount: "120.00" }); // fully paid
        const counter = await prisma.invoiceCounter.findUniqueOrThrow({
          where: { id: "default" },
        });
        if (counter.nextValue < 9003) {
          await prisma.invoiceCounter.update({
            where: { id: "default" },
            data: { nextValue: 9003 },
          });
        }
        console.log("seeded/reset e2e payment invoices 0000009000–0000009002");
      } finally {
        // eslint-disable-next-line no-restricted-syntax -- restore immutability triggers
        await prisma.$executeRawUnsafe(`
          DROP TRIGGER IF EXISTS trg_invoices_reject_issued_mutation ON invoices;
          CREATE TRIGGER trg_invoices_reject_issued_mutation
          BEFORE UPDATE OR DELETE ON invoices
          FOR EACH ROW
          EXECUTE FUNCTION invoices_reject_issued_mutation();
          DROP TRIGGER IF EXISTS trg_invoice_lines_reject_issued_mutation ON invoice_lines;
          CREATE TRIGGER trg_invoice_lines_reject_issued_mutation
          BEFORE UPDATE OR DELETE ON invoice_lines
          FOR EACH ROW
          EXECUTE FUNCTION invoice_lines_reject_issued_mutation();
          DROP TRIGGER IF EXISTS trg_invoices_after_insert_credit_note ON invoices;
          CREATE TRIGGER trg_invoices_after_insert_credit_note
          AFTER INSERT ON invoices
          FOR EACH ROW
          EXECUTE FUNCTION invoices_after_insert_credit_note();
          DROP TRIGGER IF EXISTS trg_invoices_credit_note_cumulative_guard ON invoices;
          CREATE TRIGGER trg_invoices_credit_note_cumulative_guard
          BEFORE INSERT OR UPDATE ON invoices
          FOR EACH ROW
          EXECUTE FUNCTION invoices_credit_note_cumulative_guard();
          DROP TRIGGER IF EXISTS trg_payments_guard ON payments;
          CREATE TRIGGER trg_payments_guard
          BEFORE INSERT OR UPDATE OR DELETE ON payments
          FOR EACH ROW
          EXECUTE FUNCTION payments_guard();
          DROP TRIGGER IF EXISTS trg_cash_handovers_reject_mutation ON cash_handovers;
          CREATE TRIGGER trg_cash_handovers_reject_mutation
          BEFORE UPDATE OR DELETE ON cash_handovers
          FOR EACH ROW
          EXECUTE FUNCTION cash_handovers_reject_mutation();
        `);
      }
    }

    // Task 18 e2e: product + visit with 2 products; site with 4 points; frozen visit.
    // Idempotent: create missing rows, then always ensure the frozen visit has an ISSUED invoice link.
    // Reuses `office` / `client` from the Task 16–17 seed block above.
    const E2E_P18_TAG = "__e2e_products_v1__";
    const fieldP18 = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
    const areaAP18 = areaIdByKey.get("A");
    const siteTypeP18 = await prisma.siteType.findFirst();
    if (office && fieldP18 && areaAP18 && siteTypeP18 && client) {
      let p1 = await prisma.product.findFirst({ where: { name: "E2E Препарат Alpha" } });
      let p2 = await prisma.product.findFirst({ where: { name: "E2E Препарат Beta" } });
      if (!p1) {
        p1 = await prisma.product.create({
          data: {
            id: createId(),
            name: "E2E Препарат Alpha",
            activeSubstances: ["α-e2e"],
            formulation: "LIQUID",
            defaultUnit: "ML",
            recommendations: E2E_P18_TAG,
            createdById: office.id,
          },
        });
      }
      if (!p2) {
        p2 = await prisma.product.create({
          data: {
            id: createId(),
            name: "E2E Препарат Beta",
            activeSubstances: ["β-e2e"],
            formulation: "GEL",
            defaultUnit: "G",
            recommendations: E2E_P18_TAG,
            createdById: office.id,
          },
        });
      }

      let site = await prisma.site.findFirst({ where: { notes: E2E_P18_TAG } });
      if (!site) {
        site = await prisma.site.create({
          data: {
            id: createId(),
            clientId: client.id,
            areaId: areaAP18,
            siteTypeId: siteTypeP18.id,
            name: "E2E Мониторинг Обект",
            address: "ул. Точки 4, София",
            notes: E2E_P18_TAG,
            monitoringPointsCount: 0,
          },
        });
        for (let n = 1; n <= 4; n++) {
          await prisma.monitoringPoint.create({
            data: {
              id: createId(),
              siteId: site.id,
              label: `Точка ${n}`,
              type: n % 2 === 0 ? "POT" : "NEOT",
              active: true,
              createdById: office.id,
            },
          });
        }
      }

      let openVisit = await prisma.visit.findFirst({ where: { notes: E2E_P18_TAG } });
      if (!openVisit) {
        const openVisitId = createId();
        // eslint-disable-next-line no-restricted-syntax -- visit+employees
        await prisma.$transaction(async (tx) => {
          await tx.visit.create({
            data: {
              id: openVisitId,
              siteId: site!.id,
              visitDate: new Date("2026-11-10T00:00:00.000Z"),
              treatmentType: ServiceType.INSECT_CONTROL,
              chargedAmount: 55,
              rateIncludesVat: false,
              notes: E2E_P18_TAG,
              status: VisitStatus.ACTIVE,
              createdById: fieldP18.id,
              clientMutationId: createId(),
            },
          });
          await tx.visitEmployee.create({
            data: {
              id: createId(),
              visitId: openVisitId,
              userId: fieldP18.id,
              roleOnVisit: EmployeeRoleOnVisit.LEAD,
            },
          });
        });
        await prisma.visitProduct.create({
          data: {
            id: createId(),
            visitId: openVisitId,
            productId: p1.id,
            quantity: "3.000",
            unit: "ML",
            createdById: fieldP18.id,
          },
        });
        await prisma.visitProduct.create({
          data: {
            id: createId(),
            visitId: openVisitId,
            productId: p2.id,
            quantity: "1.500",
            unit: "G",
            createdById: fieldP18.id,
          },
        });
        openVisit = await prisma.visit.findUniqueOrThrow({ where: { id: openVisitId } });
      }

      let frozenVisit = await prisma.visit.findFirst({
        where: { notes: `${E2E_P18_TAG}_frozen` },
      });
      if (!frozenVisit) {
        const frozenVisitId = createId();
        // eslint-disable-next-line no-restricted-syntax -- visit+employees
        await prisma.$transaction(async (tx) => {
          await tx.visit.create({
            data: {
              id: frozenVisitId,
              siteId: site!.id,
              visitDate: new Date("2026-11-05T00:00:00.000Z"),
              treatmentType: ServiceType.RODENT_CONTROL,
              chargedAmount: 70,
              rateIncludesVat: false,
              notes: `${E2E_P18_TAG}_frozen`,
              status: VisitStatus.ACTIVE,
              createdById: fieldP18.id,
              clientMutationId: createId(),
            },
          });
          await tx.visitEmployee.create({
            data: {
              id: createId(),
              visitId: frozenVisitId,
              userId: fieldP18.id,
              roleOnVisit: EmployeeRoleOnVisit.LEAD,
            },
          });
        });
        await prisma.visitProduct.create({
          data: {
            id: createId(),
            visitId: frozenVisitId,
            productId: p1.id,
            quantity: "2.000",
            unit: "ML",
            createdById: fieldP18.id,
          },
        });
        frozenVisit = await prisma.visit.findUniqueOrThrow({ where: { id: frozenVisitId } });
      }

      // One statement per executeRawUnsafe — Prisma/pg only runs the first statement otherwise.
      const existingIssued = await prisma.invoiceVisit.findFirst({
        where: {
          visitId: frozenVisit.id,
          invoice: { status: "ISSUED" },
        },
      });
      if (!existingIssued) {
        const invId = createId();
        const legalName = client.name.replace(/'/g, "''");
        const eik = (client.eik ?? "").replace(/'/g, "''");
        // eslint-disable-next-line no-restricted-syntax -- draft + issue for freeze seed
        await prisma.$executeRawUnsafe(`
          INSERT INTO invoices (
            id, number, status, document_type, client_id,
            currency, net_amount, vat_amount, gross_amount, billing_month,
            notes, created_by, created_at, updated_at
          ) VALUES (
            '${invId}'::uuid, NULL, 'DRAFT', 'INVOICE', '${client.id}'::uuid,
            'EUR', 0, 0, 0, DATE '2026-11-01',
            '${E2E_P18_TAG}', '${office.id}'::uuid, NOW(), NOW()
          )`);
        // eslint-disable-next-line no-restricted-syntax -- link visit
        await prisma.$executeRawUnsafe(`
          INSERT INTO invoice_visit (id, invoice_id, visit_id)
          VALUES ('${createId()}'::uuid, '${invId}'::uuid, '${frozenVisit.id}'::uuid)
          ON CONFLICT DO NOTHING`);
        // eslint-disable-next-line no-restricted-syntax -- issue (writes visit_products_snapshot)
        await prisma.$executeRawUnsafe(`
          UPDATE invoices SET
            status = 'ISSUED',
            number = '0000000099',
            issued_at = NOW(),
            issued_by = '${office.id}'::uuid,
            client_legal_name = '${legalName}',
            client_eik = '${eik}',
            client_vat_number = '',
            client_registered_address = 'E2E',
            client_legal_representative = 'E2E',
            net_amount = 70.00,
            vat_amount = 14.00,
            gross_amount = 84.00,
            due_date = (NOW() AT TIME ZONE 'Europe/Sofia')::date + 30,
            updated_at = NOW()
          WHERE id = '${invId}'::uuid`);
        console.log("seeded/repaired e2e products frozen invoice 0000000099");
      } else {
        console.log("e2e products / monitoring / frozen visit already linked");
      }

      // Task 16 e2e expects credit-note 0000000101 for invoice 0100. Payment seed
      // bumps the counter for 9000–9002; pin it back to 101 after Task 18.
      // Frozen visit uses explicit number 0000000099 (below the 0100/0101 band).
      // Payment fixtures live at 9000+ so batch/issue allocate (102…) never hits them.
      await prisma.invoiceCounter.update({
        where: { id: "default" },
        data: { nextValue: 101 },
      });
    }

    // Task 22 e2e fixtures (tag __e2e_task22_v1__): partial/full credit notes and
    // 0% VAT invoices. High number band 9100+ (wiped with every Task 16 reset
    // above, so re-seeding is idempotent). Drafts (number NULL) are deleted by tag.
    //   9100 gross 120 + credit 9101 (30% = 36.00)  → stays ISSUED, outstanding 84.00
    //   9102 gross 120 + credit 9103 (50% = 60.00)  → stays ISSUED, outstanding 60.00
    //   9104 gross 120 + credit 9105 (100%)         → CANCELLED_BY_CREDIT_NOTE (via trigger)
    //   9106 0% VAT with vat_basis filled           → ISSUED
    //   draft 0% VAT without vat_basis              → issue rejected 409 VAT_BASIS_REQUIRED
    const E2E_T22_TAG = "__e2e_task22_v1__";
    const T22_VAT_BASIS = "чл. 113, ал. 9 ЗДДС";
    if (office && client) {
      const officeT22 = office;
      const clientT22 = client;
      // Idempotent: remove tagged drafts (lines first; FK RESTRICT, no cascade).
      const oldDrafts = await prisma.invoice.findMany({
        where: { notes: E2E_T22_TAG, status: InvoiceStatus.DRAFT },
        select: { id: true },
      });
      if (oldDrafts.length > 0) {
        const draftIds = oldDrafts.map((d) => d.id);
        await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: draftIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: draftIds } } });
      }

      async function createIssuedDoc(opts: {
        number: number;
        documentType: "INVOICE" | "CREDIT_NOTE";
        net: string;
        vat: string;
        vatRate: string;
        vatBasis: string | null;
        description: string;
        referencesInvoiceId?: string;
        reason?: string;
        dueDate: string;
      }): Promise<string> {
        const number = formatInvoiceNumber(opts.number);
        const existing = await prisma.invoice.findUnique({ where: { number } });
        if (existing) return existing.id;
        const id = createId();
        await prisma.invoice.create({
          data: {
            id,
            number,
            status: InvoiceStatus.ISSUED,
            documentType: opts.documentType,
            clientId: clientT22.id,
            issuedAt: new Date("2026-11-02T10:00:00.000Z"),
            issuedById: officeT22.id,
            clientLegalName: clientT22.name,
            clientEik: clientT22.eik ?? "",
            clientVatNumber: clientT22.vatNumber ?? "",
            clientRegisteredAddress: clientT22.registeredAddress ?? "",
            clientLegalRepresentative: clientT22.legalRepresentative ?? "",
            clientEmail: clientT22.email ?? "office@e2e.local",
            clientPhone: clientT22.phone,
            currency: CURRENCY,
            netAmount: opts.net,
            vatAmount: opts.vat,
            grossAmount: (Number(opts.net) + Number(opts.vat)).toFixed(2),
            notes: E2E_T22_TAG,
            // invoices_billing_month_chk: INVOICE needs one, credit/debit notes must not.
            billingMonth:
              opts.documentType === "INVOICE" ? new Date("2026-11-01T00:00:00.000Z") : null,
            dueDate: new Date(`${opts.dueDate}T00:00:00.000Z`),
            referencesInvoiceId: opts.referencesInvoiceId ?? null,
            creditNoteReason: opts.reason ?? null,
            createdById: officeT22.id,
          },
        });
        await prisma.invoiceLine.create({
          data: {
            id: createId(),
            invoiceId: id,
            lineNo: 1,
            description: opts.description,
            quantity: "1.000",
            unitPrice: opts.net,
            vatRate: opts.vatRate,
            lineTotal: opts.net,
            vatAmount: opts.vat,
            vatBasis: opts.vatBasis,
          },
        });
        return id;
      }

      const standard = { vatRate: "20.00", vatBasis: null } as const;
      const partial30 = await createIssuedDoc({
        number: 9100,
        documentType: "INVOICE",
        net: "100.00",
        vat: "20.00",
        description: "E2E услуга (частичен кредит 30%)",
        dueDate: "2026-12-31",
        ...standard,
      });
      await createIssuedDoc({
        number: 9101,
        documentType: "CREDIT_NOTE",
        net: "30.00",
        vat: "6.00",
        description: "Кредитно известие 30%",
        referencesInvoiceId: partial30,
        reason: "частично намаление 30%",
        dueDate: "2026-12-31",
        ...standard,
      });
      const partial50 = await createIssuedDoc({
        number: 9102,
        documentType: "INVOICE",
        net: "100.00",
        vat: "20.00",
        description: "E2E услуга (частичен кредит 50%)",
        dueDate: "2026-12-31",
        ...standard,
      });
      await createIssuedDoc({
        number: 9103,
        documentType: "CREDIT_NOTE",
        net: "50.00",
        vat: "10.00",
        description: "Кредитно известие 50%",
        referencesInvoiceId: partial50,
        reason: "частично намаление 50%",
        dueDate: "2026-12-31",
        ...standard,
      });
      const fullCredit = await createIssuedDoc({
        number: 9104,
        documentType: "INVOICE",
        net: "100.00",
        vat: "20.00",
        description: "E2E услуга (пълно кредитно)",
        dueDate: "2026-12-31",
        ...standard,
      });
      // AFTER INSERT trigger cancels the original: full gross equals original gross.
      await createIssuedDoc({
        number: 9105,
        documentType: "CREDIT_NOTE",
        net: "100.00",
        vat: "20.00",
        description: "Кредитно известие 100%",
        referencesInvoiceId: fullCredit,
        reason: "пълно анулиране",
        dueDate: "2026-12-31",
        ...standard,
      });
      await createIssuedDoc({
        number: 9106,
        documentType: "INVOICE",
        net: "100.00",
        vat: "0.00",
        vatRate: "0.00",
        vatBasis: T22_VAT_BASIS,
        description: "E2E доставка с 0% ДДС",
        dueDate: "2026-12-31",
      });

      // Draft 0% line WITHOUT vat_basis (CHECK allows NULL for 0%; API rejects at issue).
      const draftZeroId = createId();
      await prisma.invoice.create({
        data: {
          id: draftZeroId,
          status: InvoiceStatus.DRAFT,
          documentType: DocumentType.INVOICE,
          clientId: clientT22.id,
          currency: CURRENCY,
          netAmount: "0",
          vatAmount: "0",
          grossAmount: "0",
          notes: E2E_T22_TAG,
          billingMonth: new Date("2026-11-01T00:00:00.000Z"),
          createdById: officeT22.id,
        },
      });
      await prisma.invoiceLine.create({
        data: {
          id: createId(),
          invoiceId: draftZeroId,
          lineNo: 1,
          description: "E2E чернова 0% ДДС без основание",
          quantity: "1.000",
          unitPrice: "50.00",
          vatRate: "0.00",
          lineTotal: "50.00",
          vatAmount: "0.00",
          vatBasis: null,
        },
      });
      console.log(
        "seeded e2e task22 invoices 9100–9106 (partial 30%/50%, full credit, 0% VAT) + 0% draft without vat_basis",
      );
    }

    // Task 23 e2e fixtures (tag __e2e_task23_v1__). Dedicated area/clients/sites so
    // batch runs scoped by area never touch other fixtures. Fixed batch month 2026-08:
    //   site «Дължим» : QUARTERLY, start 2026-02-01 → due months 02/05/08/11  (D3 due)
    //   site «Недължим»: QUARTERLY, start 2026-03-01 → due months 03/06/09/12 (D3 NOT_DUE)
    //   «Дължим» has 3 free ACTIVE visits in 2026-08 + 1 visit already on ISSUED 9301 (D4)
    //   9301 INVOICE with site_id+area_id, 9302 DEBIT_NOTE 6.00 on it (D7),
    //   9303 INVOICE with site_id NULL (D29 «—» group)
    //   client «Непълен»: no registered address / MOL → issue 422 CLIENT_ISSUE_DATA_INCOMPLETE (D9)
    //   SMS + FOOD_SAMPLING agreements (D24)
    //   sweep fixtures at EXACT thresholds: cert +7d, cert +14d, agreement +14d (D26)
    // Numbers 9301+ are wiped with every Task 16 reset above (≥101), so re-seeding is
    // idempotent; batch drafts (number NULL) and sweep notifications are cleared below.
    const E2E_T23_TAG = "__e2e_task23_v1__";
    const E2E_T23_SWEEP_TAG = "__e2e_task23_sweep_v1__";
    const T23_AREA_NAME = "Я Task23 E2E Район";
    const T23_BATCH_MONTH = "2026-08";
    const siteTypeT23 = await prisma.siteType.findFirst();
    const fieldT23 = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
    if (office && client && siteTypeT23 && fieldT23) {
      const officeT23 = office;
      const fieldUserT23 = fieldT23;
      const siteTypeIdT23 = siteTypeT23.id;

      let areaT23 = await prisma.area.findFirst({ where: { name: T23_AREA_NAME } });
      if (!areaT23) {
        areaT23 = await prisma.area.create({
          data: { id: createId(), name: T23_AREA_NAME, isActive: true },
        });
      } else if (!areaT23.isActive) {
        areaT23 = await prisma.area.update({
          where: { id: areaT23.id },
          data: { isActive: true },
        });
      }
      const areaIdT23 = areaT23.id;

      async function ensureT23Client(opts: {
        name: string;
        eik: string;
        complete: boolean;
      }) {
        const data = {
          kind: "COMPANY" as const,
          name: opts.name,
          nameNormalized: opts.name.toLowerCase(),
          eik: opts.eik,
          vatNumber: null,
          registeredAddress: opts.complete ? "гр. София, ул. Task23 1" : null,
          legalRepresentative: opts.complete ? "Иван Task23" : null,
          email: `${opts.eik}@e2e.local`,
          notifyByEmail: false,
          isActive: true,
          notes: E2E_T23_TAG,
        };
        const existing = await prisma.client.findFirst({
          where: { OR: [{ eik: opts.eik }, { name: opts.name, notes: E2E_T23_TAG }] },
        });
        if (existing) {
          return prisma.client.update({ where: { id: existing.id }, data });
        }
        return prisma.client.create({ data: { id: createId(), ...data } });
      }
      const clientCompleteT23 = await ensureT23Client({
        name: "E2E T23 Клиент",
        eik: "990002305",
        complete: true,
      });
      // Reset every run: the D9 flow fills these in through the API.
      const clientIncompleteT23 = await ensureT23Client({
        name: "E2E T23 Непълен клиент",
        eik: "990002312",
        complete: false,
      });

      async function ensureT23Site(name: string, subscriptionStart: string) {
        let site = await prisma.site.findFirst({ where: { notes: E2E_T23_TAG, name } });
        if (!site) {
          site = await prisma.site.create({
            data: {
              id: createId(),
              clientId: clientCompleteT23.id,
              areaId: areaIdT23,
              siteTypeId: siteTypeIdT23,
              name,
              address: "ул. Task23 2, София",
              notes: E2E_T23_TAG,
              monitoringPointsCount: 0,
            },
          });
        }
        const sub = await prisma.subscription.findFirst({
          where: { siteId: site.id, notes: E2E_T23_TAG },
        });
        const subData = {
          services: [ServiceType.INSECT_CONTROL],
          frequency: SubscriptionFrequency.QUARTERLY,
          rate: "90.00",
          rateIncludesVat: false,
          startDate: new Date(`${subscriptionStart}T00:00:00.000Z`),
          endDate: null,
        };
        if (sub) {
          await prisma.subscription.update({ where: { id: sub.id }, data: subData });
        } else {
          await prisma.subscription.create({
            data: { id: createId(), siteId: site.id, notes: E2E_T23_TAG, ...subData },
          });
        }
        return site;
      }
      const siteDueT23 = await ensureT23Site("E2E T23 Дължим обект", "2026-02-01");
      const siteNotDueT23 = await ensureT23Site("E2E T23 Недължим обект", "2026-03-01");

      // Remove batch drafts from earlier runs (lines/links first; FK RESTRICT).
      const staleDrafts = await prisma.invoice.findMany({
        where: {
          status: InvoiceStatus.DRAFT,
          siteId: { in: [siteDueT23.id, siteNotDueT23.id] },
        },
        select: { id: true },
      });
      if (staleDrafts.length > 0) {
        const staleIds = staleDrafts.map((d) => d.id);
        await prisma.invoiceVisit.deleteMany({ where: { invoiceId: { in: staleIds } } });
        await prisma.invoiceLine.deleteMany({ where: { invoiceId: { in: staleIds } } });
        await prisma.invoice.deleteMany({ where: { id: { in: staleIds } } });
      }

      // D4 visits on the «Дължим» site: 3 free + 1 destined for the ISSUED 9301.
      const visitDates = ["2026-08-05", "2026-08-12", "2026-08-20", "2026-08-25"];
      const visitIdByDate = new Map<string, string>();
      for (const date of visitDates) {
        let visit = await prisma.visit.findFirst({
          where: { siteId: siteDueT23.id, notes: E2E_T23_TAG, visitDate: new Date(`${date}T00:00:00.000Z`) },
        });
        if (!visit) {
          visit = await prisma.visit.create({
            data: {
              id: createId(),
              siteId: siteDueT23.id,
              visitDate: new Date(`${date}T00:00:00.000Z`),
              treatmentType: ServiceType.INSECT_CONTROL,
              chargedAmount: "50.00",
              rateIncludesVat: true,
              status: VisitStatus.ACTIVE,
              notes: E2E_T23_TAG,
              createdById: officeT23.id,
              clientMutationId: createId(),
              employees: {
                create: {
                  id: createId(),
                  userId: fieldUserT23.id,
                  roleOnVisit: EmployeeRoleOnVisit.LEAD,
                },
              },
            },
          });
        }
        visitIdByDate.set(date, visit.id);
      }

      async function createT23Doc(opts: {
        number: number;
        documentType: "INVOICE" | "DEBIT_NOTE";
        clientId: string;
        net: string;
        vat: string;
        siteId: string | null;
        areaId: string | null;
        issuedAt: string;
        description: string;
        referencesInvoiceId?: string;
      }): Promise<string> {
        const number = formatInvoiceNumber(opts.number);
        const existing = await prisma.invoice.findUnique({ where: { number } });
        if (existing) return existing.id;
        const owner = await prisma.client.findUniqueOrThrow({ where: { id: opts.clientId } });
        const id = createId();
        await prisma.invoice.create({
          data: {
            id,
            number,
            status: InvoiceStatus.ISSUED,
            documentType: opts.documentType,
            clientId: owner.id,
            siteId: opts.siteId,
            areaId: opts.areaId,
            issuedAt: new Date(opts.issuedAt),
            issuedById: officeT23.id,
            clientLegalName: owner.name,
            clientEik: owner.eik ?? "",
            clientVatNumber: owner.vatNumber ?? "",
            clientRegisteredAddress: owner.registeredAddress ?? "",
            clientLegalRepresentative: owner.legalRepresentative ?? "",
            clientEmail: owner.email ?? "office@e2e.local",
            clientPhone: owner.phone,
            currency: CURRENCY,
            netAmount: opts.net,
            vatAmount: opts.vat,
            grossAmount: (Number(opts.net) + Number(opts.vat)).toFixed(2),
            notes: E2E_T23_TAG,
            // Not the batch month, so batch idempotency (site, billing_month) is untouched.
            billingMonth:
              opts.documentType === "INVOICE" ? new Date("2026-07-01T00:00:00.000Z") : null,
            dueDate: new Date("2027-12-31T00:00:00.000Z"),
            referencesInvoiceId: opts.referencesInvoiceId ?? null,
            createdById: officeT23.id,
          },
        });
        await prisma.invoiceLine.create({
          data: {
            id: createId(),
            invoiceId: id,
            lineNo: 1,
            description: opts.description,
            quantity: "1.000",
            unitPrice: opts.net,
            vatRate: "20.00",
            lineTotal: opts.net,
            vatAmount: opts.vat,
          },
        });
        return id;
      }

      const withSite = await createT23Doc({
        number: 9301,
        documentType: "INVOICE",
        clientId: clientCompleteT23.id,
        net: "100.00",
        vat: "20.00",
        siteId: siteDueT23.id,
        areaId: areaIdT23,
        issuedAt: "2026-08-26T10:00:00.000Z",
        description: "E2E T23 фактура с обект",
      });
      // The 08-25 visit is already billed on an ISSUED invoice → batch must skip it.
      const linkedVisitId = visitIdByDate.get("2026-08-25")!;
      const existingLink = await prisma.invoiceVisit.findFirst({
        where: { visitId: linkedVisitId },
      });
      if (!existingLink) {
        await prisma.invoiceVisit.create({
          data: { id: createId(), invoiceId: withSite, visitId: linkedVisitId },
        });
      }
      await createT23Doc({
        number: 9302,
        documentType: "DEBIT_NOTE",
        clientId: clientCompleteT23.id,
        net: "5.00",
        vat: "1.00",
        siteId: null,
        areaId: null,
        issuedAt: "2026-08-26T11:00:00.000Z",
        description: "E2E T23 дебитно известие 6.00",
        referencesInvoiceId: withSite,
      });
      await createT23Doc({
        number: 9303,
        documentType: "INVOICE",
        clientId: clientCompleteT23.id,
        net: "50.00",
        vat: "10.00",
        siteId: null,
        areaId: null,
        issuedAt: "2026-08-27T10:00:00.000Z",
        description: "E2E T23 фактура без обект (site_id NULL)",
      });

      // D24 agreements: one per AgreementServiceType (SMS / FOOD_SAMPLING).
      // Expiry ~60d ahead so they stay near the top of expiresAt-asc lists.
      const t23AgreeExpires = (() => {
        const d = new Date(`${todayInSofia(new Date())}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 60);
        return d;
      })();
      for (const serviceType of [
        AgreementServiceType.SMS,
        AgreementServiceType.FOOD_SAMPLING,
      ]) {
        const existingAgr = await prisma.agreement.findFirst({
          where: { notes: E2E_T23_TAG, serviceType },
        });
        if (existingAgr) {
          await prisma.agreement.update({
            where: { id: existingAgr.id },
            data: {
              expiresAt: t23AgreeExpires,
              status: AgreementStatus.ACTIVE,
              clientId: clientCompleteT23.id,
              siteId: siteDueT23.id,
            },
          });
        } else {
          await prisma.agreement.create({
            data: {
              id: createId(),
              clientId: clientCompleteT23.id,
              siteId: siteDueT23.id,
              serviceType,
              signedAt: new Date("2026-01-01T00:00:00.000Z"),
              expiresAt: t23AgreeExpires,
              contractValue: "600.00",
              status: AgreementStatus.ACTIVE,
              notes: E2E_T23_TAG,
              createdById: officeT23.id,
            },
          });
        }
      }

      // D26 sweep fixtures at EXACT EXPIRY_THRESHOLD_DAYS (7 / 14), relative to today.
      const todayT23 = todayInSofia(new Date());
      const plusDaysT23 = (n: number): string => {
        const d = new Date(`${todayT23}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + n);
        return d.toISOString().slice(0, 10);
      };
      for (const days of [7, 14]) {
        const fullName = `E2E T23 Служител +${days}д`;
        let emp = await prisma.clientEmployee.findFirst({
          where: { fullName, notes: E2E_T23_SWEEP_TAG },
        });
        if (!emp) {
          emp = await prisma.clientEmployee.create({
            data: {
              id: createId(),
              clientId: clientCompleteT23.id,
              fullName,
              jobTitle: "Готвач",
              siteId: siteDueT23.id,
              notes: E2E_T23_SWEEP_TAG,
              createdById: officeT23.id,
            },
          });
        }
        const next = new Date(`${plusDaysT23(days)}T00:00:00.000Z`);
        const cert = await prisma.healthCertificate.findFirst({
          where: { clientEmployeeId: emp.id, notes: E2E_T23_SWEEP_TAG },
        });
        if (cert) {
          await prisma.healthCertificate.update({
            where: { id: cert.id },
            data: { nextRenewalAt: next },
          });
        } else {
          await prisma.healthCertificate.create({
            data: {
              id: createId(),
              clientEmployeeId: emp.id,
              lastCertifiedAt: new Date(`${addCalendarMonths(plusDaysT23(days), -12)}T00:00:00.000Z`),
              nextRenewalAt: next,
              notes: E2E_T23_SWEEP_TAG,
              createdById: officeT23.id,
            },
          });
        }
      }
      // Renew copies notes onto the tip — never force ACTIVE on a parent that already
      // has a child, or the agreements UI shows a renew button that 409s.
      const sweepTagged = await prisma.agreement.findMany({
        where: { notes: E2E_T23_SWEEP_TAG },
        include: { renewals: { select: { id: true } } },
        orderBy: { createdAt: "desc" },
      });
      for (const row of sweepTagged) {
        if (row.renewals.length > 0 && row.status !== AgreementStatus.RENEWED) {
          await prisma.agreement.update({
            where: { id: row.id },
            data: { status: AgreementStatus.RENEWED },
          });
        }
      }
      const sweepAgreementExpires = new Date(`${plusDaysT23(14)}T00:00:00.000Z`);
      const sweepTip = sweepTagged.find((row) => row.renewals.length === 0);
      if (sweepTip) {
        await prisma.agreement.update({
          where: { id: sweepTip.id },
          data: { expiresAt: sweepAgreementExpires, status: AgreementStatus.ACTIVE },
        });
      } else {
        await prisma.agreement.create({
          data: {
            id: createId(),
            clientId: clientCompleteT23.id,
            siteId: siteNotDueT23.id,
            serviceType: AgreementServiceType.OTHER,
            signedAt: new Date(`${addCalendarMonths(plusDaysT23(14), -12)}T00:00:00.000Z`),
            expiresAt: sweepAgreementExpires,
            contractValue: "0.00",
            status: AgreementStatus.ACTIVE,
            notes: E2E_T23_SWEEP_TAG,
            createdById: officeT23.id,
          },
        });
      }
      // Notifications are deduped per (recipient, kind, entity, threshold): clear earlier
      // sweeps for these entities so «Изпълни сега» creates rows again on every run.
      // eslint-disable-next-line no-restricted-syntax -- e2e reset of immutable notifications
      await prisma.$executeRawUnsafe(`
        DROP TRIGGER IF EXISTS trg_notifications_no_delete ON notifications;
        DELETE FROM email_events
        WHERE notification_id IN (
          SELECT n.id FROM notifications n
          WHERE n.entity_id IN (SELECT id FROM health_certificates WHERE notes = '${E2E_T23_SWEEP_TAG}')
             OR n.entity_id IN (SELECT id FROM agreements WHERE notes = '${E2E_T23_SWEEP_TAG}')
        );
        DELETE FROM notifications
        WHERE entity_id IN (SELECT id FROM health_certificates WHERE notes = '${E2E_T23_SWEEP_TAG}')
           OR entity_id IN (SELECT id FROM agreements WHERE notes = '${E2E_T23_SWEEP_TAG}');
        CREATE TRIGGER trg_notifications_no_delete
          BEFORE DELETE ON notifications
          FOR EACH ROW
          EXECUTE FUNCTION notifications_reject_delete();
      `);
      void clientIncompleteT23;
      console.log(
        `seeded e2e task23 (area «${T23_AREA_NAME}», batch month ${T23_BATCH_MONTH}: due/not-due quarterly sites, visits, invoices 9301–9303 + debit, SMS/FOOD agreements, sweep +7/+14)`,
      );
    }

    // Task 24 e2e fixtures (tag __e2e_task24_v1__): aging buckets 9401–9405, cash
    // handover for the D27 reversal flow, batch draft + free visit (409 on
    // visit-derived invoice), service-report product fields, agreements and food
    // schedules for D30. Implemented in scripts/lib/task24-seed.ts (shared with the
    // Vitest suite).
    {
      const officeT24 = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
      const fieldT24 = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
      const siteTypeT24 = await prisma.siteType.findFirst();
      if (officeT24 && fieldT24 && siteTypeT24) {
        const t24 = await seedTask24Fixtures(prisma, {
          officeUserId: officeT24.id,
          fieldUserId: fieldT24.id,
          siteTypeId: siteTypeT24.id,
        });
        // Older seeds attached generic «E2E Обект N» / compliance sites to whichever
        // client was first alphabetically — sometimes T24. D28 asserts site labels
        // are only «E2E T24*»; re-home strays onto the bootstrap client.
        const bootstrapClient = await prisma.client.findFirst({
          where: { notes: E2E_BOOTSTRAP_CLIENT_TAG },
        });
        if (bootstrapClient) {
          const moved = await prisma.site.updateMany({
            where: {
              clientId: t24.clientId,
              NOT: { notes: { startsWith: "__e2e_task24_v1__" } },
            },
            data: { clientId: bootstrapClient.id },
          });
          if (moved.count > 0) {
            console.log(`re-homed ${moved.count} non-T24 sites off E2E T24 Клиент`);
          }
        }
        console.log(
          `seeded e2e task24 (area «${"Я Task24 E2E Район"}»: aging 9401–9405, handover ${t24.handoverId}, batch draft ${t24.batchInvoiceId}, report visit ${t24.reportVisitId})`,
        );
      }
    }

    // Task 19 e2e: client with 2 employees, certs, agreement, food schedule.
    const E2E_P19_TAG = "__e2e_compliance_v1__";
    const officeP19 = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
    const areaAP19 = areaIdByKey.get("A");
    const siteTypeP19 = await prisma.siteType.findFirst();
    // Prefer bootstrap so compliance site never lands on T23/T24 (D28 labels).
    const clientP19 =
      (await prisma.client.findFirst({
        where: { notes: E2E_BOOTSTRAP_CLIENT_TAG, isActive: true },
      })) ??
      (await prisma.client.findFirst({
        where: { isActive: true },
        orderBy: { name: "asc" },
      }));
    if (officeP19 && areaAP19 && siteTypeP19 && clientP19) {
      let siteP19 = await prisma.site.findFirst({ where: { notes: E2E_P19_TAG } });
      if (!siteP19) {
        siteP19 = await prisma.site.create({
          data: {
            id: createId(),
            clientId: clientP19.id,
            areaId: areaAP19,
            siteTypeId: siteTypeP19.id,
            name: "E2E Сертификати Обект",
            address: "ул. GDPR 19, София",
            notes: E2E_P19_TAG,
            monitoringPointsCount: 0,
          },
        });
      }

      const asOf = todayInSofia(new Date());
      let emp1 = await prisma.clientEmployee.findFirst({
        where: { fullName: "E2E Служител Актуален", notes: E2E_P19_TAG },
      });
      if (!emp1) {
        emp1 = await prisma.clientEmployee.create({
          data: {
            id: createId(),
            clientId: clientP19.id,
            fullName: "E2E Служител Актуален",
            jobTitle: "Управител",
            siteId: siteP19.id,
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }
      let emp2 = await prisma.clientEmployee.findFirst({
        where: { fullName: "E2E Служител Изтекъл", notes: E2E_P19_TAG },
      });
      if (!emp2) {
        emp2 = await prisma.clientEmployee.create({
          data: {
            id: createId(),
            clientId: clientP19.id,
            fullName: "E2E Служител Изтекъл",
            jobTitle: "Готвач",
            siteId: siteP19.id,
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }

      const expiringIn10 = (() => {
        const d = new Date(`${asOf}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 10);
        return d.toISOString().slice(0, 10);
      })();
      const expiredAt = addCalendarMonths(asOf, -1);

      const certExpiring = await prisma.healthCertificate.findFirst({
        where: { clientEmployeeId: emp1.id, notes: E2E_P19_TAG },
      });
      if (!certExpiring) {
        await prisma.healthCertificate.create({
          data: {
            id: createId(),
            clientEmployeeId: emp1.id,
            lastCertifiedAt: new Date(
              `${addCalendarMonths(expiringIn10, -12)}T00:00:00.000Z`,
            ),
            nextRenewalAt: new Date(`${expiringIn10}T00:00:00.000Z`),
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }
      const certExpired = await prisma.healthCertificate.findFirst({
        where: { clientEmployeeId: emp2.id, notes: E2E_P19_TAG },
      });
      if (!certExpired) {
        await prisma.healthCertificate.create({
          data: {
            id: createId(),
            clientEmployeeId: emp2.id,
            lastCertifiedAt: new Date(
              `${addCalendarMonths(expiredAt, -12)}T00:00:00.000Z`,
            ),
            nextRenewalAt: new Date(`${expiredAt}T00:00:00.000Z`),
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }

      const agreeExpires = (() => {
        const d = new Date(`${asOf}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 5);
        return d.toISOString().slice(0, 10);
      })();
      const existingAgree = await prisma.agreement.findFirst({
        where: { notes: E2E_P19_TAG, status: AgreementStatus.ACTIVE },
      });
      if (!existingAgree) {
        await prisma.agreement.create({
          data: {
            id: createId(),
            clientId: clientP19.id,
            siteId: siteP19.id,
            serviceType: AgreementServiceType.SMS,
            signedAt: new Date(`${addCalendarMonths(agreeExpires, -12)}T00:00:00.000Z`),
            expiresAt: new Date(`${agreeExpires}T00:00:00.000Z`),
            contractValue: "1500.00",
            status: AgreementStatus.ACTIVE,
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }

      const existingSched = await prisma.foodSamplingSchedule.findFirst({
        where: { notes: E2E_P19_TAG, active: true },
      });
      if (!existingSched) {
        await prisma.foodSamplingSchedule.create({
          data: {
            id: createId(),
            siteId: siteP19.id,
            serviceType: ServiceType.DISINFECTION,
            cadenceMonths: 3,
            nextDueAt: new Date(`${asOf}T00:00:00.000Z`),
            active: true,
            notes: E2E_P19_TAG,
            createdById: officeP19.id,
          },
        });
      }
      console.log("seeded e2e compliance (Task 19)");
    }

    await seedE2eNotifications(prisma);
    await seedTask25Fixtures(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function seedE2eNotifications(prisma: PrismaClient): Promise<void> {
  const admin = await prisma.user.findUnique({ where: { email: "admin@e2e.local" } });
  const office = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
  const field = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
  if (!admin || !office || !field) return;

  // Prefer invoice 0000000100 (survives the Task 16 wipe of numbers ≥ 101).
  // findFirst(ISSUED) alone is unsafe: on re-seed the wipe deletes 9100+/9301+/9401+
  // while notification rows are immutable, leaving a stale entityId → ADMIN bell 404.
  const invoice =
    (await prisma.invoice.findUnique({
      where: { number: formatInvoiceNumber(100) },
    })) ??
    (await prisma.invoice.findFirst({
      where: {
        status: InvoiceStatus.ISSUED,
        documentType: DocumentType.INVOICE,
        number: { not: null },
      },
      orderBy: { number: "asc" },
    }));
  if (!invoice) {
    console.warn("skip e2e notifications: no ISSUED invoice for INVOICE_OVERDUE entityId");
    return;
  }
  const asOf = todayInSofia(new Date());
  const expires = new Date(`${asOf}T00:00:00.000Z`);
  expires.setUTCDate(expires.getUTCDate() + 30);

  const rows = [
    {
      id: "019a0000-0000-7000-8000-0000000000a1",
      userId: admin.id,
      kind: NotificationKind.CERTIFICATE_EXPIRING,
      entityType: "health_certificates",
      entityId: "019a0000-0000-7000-8000-0000000000a1",
      thresholdDay: 7,
      priority: NotificationPriority.HIGH,
      titleI18nKey: "kinds.CERTIFICATE_EXPIRING.title",
      bodyI18nKey: "kinds.CERTIFICATE_EXPIRING.body",
      bodyParams: { siteName: "E2E-N-CERT", expiresAt: expires.toISOString().slice(0, 10), thresholdDay: 7 },
      readAt: null as Date | null,
      dismissedAt: null as Date | null,
    },
    {
      id: "019a0000-0000-7000-8000-0000000000a2",
      userId: admin.id,
      kind: NotificationKind.INVOICE_OVERDUE,
      entityType: "invoices",
      entityId: invoice.id,
      thresholdDay: 0,
      priority: NotificationPriority.HIGH,
      titleI18nKey: "kinds.INVOICE_OVERDUE.title",
      bodyI18nKey: "kinds.INVOICE_OVERDUE.body",
      bodyParams: { invoiceNumber: "E2E-N-INV", dueDate: asOf, thresholdDay: 0 },
      readAt: null,
      dismissedAt: null,
    },
    {
      id: "019a0000-0000-7000-8000-0000000000b1",
      userId: office.id,
      kind: NotificationKind.FOOD_SCHEDULE_DUE,
      entityType: "food_sampling_schedules",
      entityId: "019a0000-0000-7000-8000-0000000000b1",
      thresholdDay: 0,
      priority: NotificationPriority.NORMAL,
      titleI18nKey: "kinds.FOOD_SCHEDULE_DUE.title",
      bodyI18nKey: "kinds.FOOD_SCHEDULE_DUE.body",
      bodyParams: { siteName: "E2E-N-FOOD", dueDate: asOf, thresholdDay: 0 },
      readAt: null,
      dismissedAt: null,
    },
    {
      id: "019a0000-0000-7000-8000-0000000000b2",
      userId: office.id,
      kind: NotificationKind.AGREEMENT_EXPIRING,
      entityType: "agreements",
      entityId: "019a0000-0000-7000-8000-0000000000b2",
      thresholdDay: 14,
      priority: NotificationPriority.NORMAL,
      titleI18nKey: "kinds.AGREEMENT_EXPIRING.title",
      bodyI18nKey: "kinds.AGREEMENT_EXPIRING.body",
      bodyParams: { siteName: "E2E-N-AGR", expiresAt: expires.toISOString().slice(0, 10), thresholdDay: 14 },
      readAt: null,
      dismissedAt: null,
    },
    {
      id: "019a0000-0000-7000-8000-0000000000c1",
      userId: field.id,
      kind: NotificationKind.CERTIFICATE_EXPIRING,
      entityType: "health_certificates",
      entityId: "019a0000-0000-7000-8000-0000000000c1",
      thresholdDay: 30,
      priority: NotificationPriority.NORMAL,
      titleI18nKey: "kinds.CERTIFICATE_EXPIRING.title",
      bodyI18nKey: "kinds.CERTIFICATE_EXPIRING.body",
      bodyParams: { siteName: "E2E-N-FIELD", expiresAt: expires.toISOString().slice(0, 10), thresholdDay: 30 },
      readAt: null,
      dismissedAt: null,
    },
  ];

  const e2eIds = rows.map((spec) => spec.id);
  // Recreate fixtures so entityId stays aligned (content is otherwise immutable).
  // eslint-disable-next-line no-restricted-syntax -- e2e reset of immutable notifications
  await prisma.$executeRawUnsafe(`
    DROP TRIGGER IF EXISTS trg_notifications_no_delete ON notifications;
    DELETE FROM email_events WHERE notification_id IN (${e2eIds.map((id) => `'${id}'::uuid`).join(",")});
    DELETE FROM notifications WHERE id IN (${e2eIds.map((id) => `'${id}'::uuid`).join(",")});
    CREATE TRIGGER trg_notifications_no_delete
      BEFORE DELETE ON notifications
      FOR EACH ROW
      EXECUTE FUNCTION notifications_reject_delete();
  `);
  for (const spec of rows) {
    await prisma.notification.create({
      data: {
        id: spec.id,
        recipientUserId: spec.userId,
        recipientType: NotificationRecipientType.SYSTEM_USER,
        kind: spec.kind,
        entityType: spec.entityType,
        entityId: spec.entityId,
        thresholdDay: spec.thresholdDay,
        priority: spec.priority,
        titleI18nKey: spec.titleI18nKey,
        bodyI18nKey: spec.bodyI18nKey,
        bodyParams: spec.bodyParams,
      },
    });
  }

  // Sweep noise crowds the bell/list (createdAt desc, immutable content).
  // Mark non-fixture unread rows as read so E2E-N-* fixtures stay visible.
  const staffIds = [...new Set(rows.map((spec) => spec.userId))];
  await prisma.notification.updateMany({
    where: {
      recipientType: NotificationRecipientType.SYSTEM_USER,
      recipientUserId: { in: staffIds },
      readAt: null,
      dismissedAt: null,
      id: { notIn: e2eIds },
    },
    data: { readAt: new Date() },
  });

  const site = await prisma.site.findFirst({ where: { notes: "__e2e_compliance_v1__" } });
  if (site && office) {
    const signed = new Date(expires);
    signed.setUTCFullYear(signed.getUTCFullYear() - 1);
    const notifySpecs = [
      {
        email: "e2e-notify-yes@e2e.local",
        name: "E2E Notify Yes",
        notify: true,
        tag: "__e2e_notify_yes__",
        eik: "990000001",
      },
      {
        email: "e2e-notify-no@e2e.local",
        name: "E2E Notify No",
        notify: false,
        tag: "__e2e_notify_no__",
        eik: "990000002",
      },
    ] as const;

    // Clear prior CLIENT_CONTACT rows for these agreements so a later sweep can
    // insert + enqueue again (dedup otherwise leaves Mailpit empty on re-runs).
    // eslint-disable-next-line no-restricted-syntax -- e2e reset of immutable notifications
    await prisma.$executeRawUnsafe(`
      DROP TRIGGER IF EXISTS trg_notifications_no_delete ON notifications;
      DELETE FROM email_events
      WHERE notification_id IN (
        SELECT n.id FROM notifications n
        JOIN agreements a ON a.id = n.entity_id
        WHERE n.recipient_type = 'CLIENT_CONTACT'
          AND a.notes IN ('__e2e_notify_yes__', '__e2e_notify_no__')
      );
      DELETE FROM notifications
      WHERE recipient_type = 'CLIENT_CONTACT'
        AND entity_id IN (
          SELECT id FROM agreements
          WHERE notes IN ('__e2e_notify_yes__', '__e2e_notify_no__')
        );
      CREATE TRIGGER trg_notifications_no_delete
        BEFORE DELETE ON notifications
        FOR EACH ROW
        EXECUTE FUNCTION notifications_reject_delete();
    `);

    for (const spec of notifySpecs) {
      let client = await prisma.client.findFirst({ where: { email: spec.email } });
      if (!client) {
        client = await prisma.client.create({
          data: {
            id: createId(),
            kind: "COMPANY",
            name: spec.name,
            nameNormalized: spec.name.toLowerCase(),
            email: spec.email,
            eik: spec.eik,
            registeredAddress: "гр. София, ул. E2E Notify 1",
            legalRepresentative: "E2E Notify МОЛ",
            notifyByEmail: spec.notify,
            isActive: true,
          },
        });
      } else {
        client = await prisma.client.update({
          where: { id: client.id },
          data: {
            notifyByEmail: spec.notify,
            email: spec.email,
            registeredAddress:
              client.registeredAddress?.trim() || "гр. София, ул. E2E Notify 1",
            legalRepresentative:
              client.legalRepresentative?.trim() || "E2E Notify МОЛ",
          },
        });
      }
      if (client.notifyByEmail !== spec.notify) {
        throw new Error(
          `e2e seed: ${spec.email} notifyByEmail=${String(client.notifyByEmail)} expected ${String(spec.notify)}`,
        );
      }

      const agreements = await prisma.agreement.findMany({
        where: { notes: spec.tag },
        include: { renewals: { select: { id: true } } },
        orderBy: { createdAt: "desc" },
      });
      for (const row of agreements) {
        if (row.renewals.length > 0 && row.status !== AgreementStatus.RENEWED) {
          await prisma.agreement.update({
            where: { id: row.id },
            data: { status: AgreementStatus.RENEWED },
          });
        }
      }
      let agreement = agreements.find((row) => row.renewals.length === 0);
      if (!agreement) {
        agreement = await prisma.agreement.create({
          data: {
            id: createId(),
            clientId: client.id,
            siteId: site.id,
            serviceType: AgreementServiceType.SMS,
            signedAt: signed,
            expiresAt: expires,
            contractValue: "0.00",
            status: AgreementStatus.ACTIVE,
            notes: spec.tag,
            createdById: office.id,
          },
        });
      } else {
        agreement = await prisma.agreement.update({
          where: { id: agreement.id },
          data: {
            clientId: client.id,
            siteId: site.id,
            expiresAt: expires,
            status: AgreementStatus.ACTIVE,
          },
        });
      }
      void agreement;
    }
  } else {
    throw new Error(
      "e2e seed: compliance site missing — cannot create notify clients before sweep",
    );
  }
  console.log("seeded e2e notifications");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
