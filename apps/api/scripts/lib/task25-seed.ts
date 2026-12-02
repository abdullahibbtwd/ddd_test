/**
 * Task 25 e2e fixtures:
 * - FIELD-owned uninvoiced visit on a fresh in-scope site (issue flow)
 * - OFFICE-owned uninvoiced visit (office issue / email)
 * - Visit with client that has no email (NO_RECIPIENT_EMAIL)
 * - Client with email (happy-path email)
 * - Extra unread notifications so the dashboard card can show 3
 */
import {
  ClientKind,
  createId,
  EmployeeRoleOnVisit,
  NotificationKind,
  NotificationPriority,
  NotificationRecipientType,
  ServiceType,
  VisitStatus,
} from "@ddcrm/shared";
import type { PrismaClient } from "../../src/generated/prisma/client";

export const E2E_TASK25_TAG = "__e2e_task25_v1__";

export async function seedTask25Fixtures(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.site.count({ where: { notes: E2E_TASK25_TAG } });
  if (existing > 0) {
    console.log("e2e task25 fixtures already present");
    return;
  }

  const field = await prisma.user.findUnique({ where: { email: "field@e2e.local" } });
  const office = await prisma.user.findUnique({ where: { email: "office@e2e.local" } });
  const areaA = await prisma.area.findFirst({ where: { name: "Център" } });
  const siteType = await prisma.siteType.findFirst({ where: { isActive: true } });
  if (!field || !office || !areaA || !siteType) {
    console.warn("task25 seed skipped: missing users/area/siteType");
    return;
  }

  const clientWithEmailId = createId();
  const clientNoEmailId = createId();
  await prisma.client.create({
    data: {
      id: clientWithEmailId,
      kind: ClientKind.COMPANY,
      name: "E2E T25 Клиент с имейл",
      nameNormalized: "e2e t25 клиент с имейл",
      eik: "204506043",
      vatNumber: "BG204506043",
      registeredAddress: "гр. София, ул. Тест 1",
      legalRepresentative: "Иван Тестов",
      email: "client-t25@e2e.local",
      phone: "+359888000025",
      notes: E2E_TASK25_TAG,
    },
  });
  await prisma.client.create({
    data: {
      id: clientNoEmailId,
      kind: ClientKind.COMPANY,
      name: "E2E T25 Клиент без имейл",
      nameNormalized: "e2e t25 клиент без имейл",
      eik: "121449396",
      vatNumber: "BG121449396",
      registeredAddress: "гр. София, ул. Тест 2",
      legalRepresentative: "Петър Безмейлов",
      email: null,
      phone: "+359888000026",
      notes: E2E_TASK25_TAG,
    },
  });

  const fieldSiteId = createId();
  const officeSiteId = createId();
  const noEmailSiteId = createId();

  await prisma.site.createMany({
    data: [
      {
        id: fieldSiteId,
        clientId: clientWithEmailId,
        areaId: areaA.id,
        siteTypeId: siteType.id,
        name: "E2E T25 FIELD обект",
        address: "ул. Поле 25, София",
        notes: E2E_TASK25_TAG,
      },
      {
        id: officeSiteId,
        clientId: clientWithEmailId,
        areaId: areaA.id,
        siteTypeId: siteType.id,
        name: "E2E T25 OFFICE обект",
        address: "ул. Офис 25, София",
        notes: E2E_TASK25_TAG,
      },
      {
        id: noEmailSiteId,
        clientId: clientNoEmailId,
        areaId: areaA.id,
        siteTypeId: siteType.id,
        name: "E2E T25 без имейл обект",
        address: "ул. Безмейл 25, София",
        notes: E2E_TASK25_TAG,
      },
    ],
  });

  async function createVisit(opts: {
    siteId: string;
    createdById: string;
    chargedAmount: number;
  }) {
    const visitId = createId();
    // eslint-disable-next-line no-restricted-syntax -- visit+employee same tx
    await prisma.$transaction(async (tx) => {
      await tx.visit.create({
        data: {
          id: visitId,
          siteId: opts.siteId,
          visitDate: new Date("2026-11-20T00:00:00.000Z"),
          treatmentType: ServiceType.INSECT_CONTROL,
          chargedAmount: opts.chargedAmount,
          rateIncludesVat: false,
          notes: E2E_TASK25_TAG,
          status: VisitStatus.ACTIVE,
          createdById: opts.createdById,
          clientMutationId: createId(),
        },
      });
      await tx.visitEmployee.create({
        data: {
          id: createId(),
          visitId,
          userId: opts.createdById,
          roleOnVisit: EmployeeRoleOnVisit.LEAD,
        },
      });
    });
    return visitId;
  }

  await createVisit({ siteId: fieldSiteId, createdById: field.id, chargedAmount: 120 });
  await createVisit({ siteId: officeSiteId, createdById: office.id, chargedAmount: 150 });
  await createVisit({ siteId: noEmailSiteId, createdById: office.id, chargedAmount: 80 });

  // Ensure OFFICE has ≥3 unread for dashboard card e2e.
  const officeUnread = await prisma.notification.count({
    where: {
      recipientUserId: office.id,
      readAt: null,
      dismissedAt: null,
    },
  });
  for (let i = officeUnread; i < 3; i++) {
    await prisma.notification.create({
      data: {
        id: createId(),
        recipientUserId: office.id,
        recipientType: NotificationRecipientType.SYSTEM_USER,
        kind: NotificationKind.INVOICE_OVERDUE,
        entityType: "invoices",
        entityId: createId(),
        thresholdDay: 0,
        dueDateOfThisNotification: new Date("2026-11-01T00:00:00.000Z"),
        priority: NotificationPriority.NORMAL,
        titleI18nKey: "kinds.INVOICE_OVERDUE.title",
        bodyI18nKey: "kinds.INVOICE_OVERDUE.body",
        bodyParams: { invoiceNumber: `T25-${i}`, dueDate: "2026-11-01", thresholdDay: 0 },
      },
    });
  }

  console.log("seeded e2e task25 fixtures");
}
