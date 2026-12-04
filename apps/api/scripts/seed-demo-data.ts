/**
 * Realistic Bulgarian demo data for the user manual (Task 28).
 * Prefixed with "[DEMO]" so it never mixes with production clients.
 *
 *   pnpm seed:demo
 *
 * Safe to re-run: upserts demo users by email and demo clients by EIK;
 * sites/visits tagged with NOTES_TAG are skipped when already present.
 */
import {
  ClientKind,
  createId,
  EmployeeRoleOnVisit,
  MonitoringPointType,
  normalizeClientName,
  normalizePhone,
  PaymentMethod,
  Role,
  ServiceType,
  SiteStatus,
  SubscriptionFrequency,
  validateEik,
  VisitStatus,
} from "@ddcrm/shared";
import { PrismaPg } from "@prisma/adapter-pg";
import { hashPassword } from "../src/auth/password";
import { loadEnvFiles } from "../src/config/load-env";
import { parseEnv } from "../src/config/env.schema";
import { PrismaClient } from "../src/generated/prisma/client";
import { runAppTransaction } from "../src/prisma/run-transaction";
import { upsertRealCompanyProfile } from "./lib/company-profile-seed";

const NOTES_TAG = "__demo_manual_v1__";
const DEMO_PREFIX = "[DEMO]";

const AREAS = [
  { key: "A", name: "Център" },
  { key: "B", name: "Изток" },
  { key: "C", name: "Запад" },
] as const;

const DEMO_USERS = [
  {
    email: "admin@demo.local",
    name: "Демо Администратор",
    role: Role.ADMIN,
    password: "DemoAdminPass1!",
    areaKeys: [] as string[],
  },
  {
    email: "office@demo.local",
    name: "Демо Офис",
    role: Role.OFFICE,
    password: "DemoOfficePass1!",
    areaKeys: [] as string[],
  },
  {
    email: "field@demo.local",
    name: "Демо Терен",
    role: Role.FIELD,
    password: "DemoFieldPass1!",
    areaKeys: ["A", "B"],
  },
] as const;

type DemoClient = {
  name: string;
  eik: string;
  address: string;
  mol: string;
  phone: string;
  email: string;
  siteName: string;
  areaKey: "A" | "B" | "C";
  city: string;
  monitoringPoints: number;
};

/** Checksum-valid ЕИК values reserved for demo (90000001x series). */
const DEMO_CLIENTS: DemoClient[] = [
  {
    name: `${DEMO_PREFIX} Ресторант Мусала ЕООД`,
    eik: "900000016",
    address: "гр. София, ул. Витоша 45",
    mol: "Иван Петров",
    phone: "02 988 1122",
    email: "musala@demo.local",
    siteName: `${DEMO_PREFIX} Ресторант Мусала — зала`,
    areaKey: "A",
    city: "София",
    monitoringPoints: 4,
  },
  {
    name: `${DEMO_PREFIX} Фирма Тест ООД`,
    eik: "900000023",
    address: "гр. Пловдив, бул. Руски 18",
    mol: "Мария Георгиева",
    phone: "032 620 440",
    email: "firma-test@demo.local",
    siteName: `${DEMO_PREFIX} Фирма Тест — склад`,
    areaKey: "B",
    city: "Пловдив",
    monitoringPoints: 6,
  },
  {
    name: `${DEMO_PREFIX} Хотел Рила АД`,
    eik: "900000030",
    address: "гр. София, бул. България 69",
    mol: "Георги Димитров",
    phone: "02 870 3300",
    email: "rila@demo.local",
    siteName: `${DEMO_PREFIX} Хотел Рила — кухня`,
    areaKey: "A",
    city: "София",
    monitoringPoints: 8,
  },
  {
    name: `${DEMO_PREFIX} Пекарна Хлебна къща ЕООД`,
    eik: "900000048",
    address: "гр. Варна, ул. Драгоман 7",
    mol: "Петя Иванова",
    phone: "052 601 220",
    email: "hlebna@demo.local",
    siteName: `${DEMO_PREFIX} Пекарна Хлебна къща`,
    areaKey: "C",
    city: "Варна",
    monitoringPoints: 3,
  },
  {
    name: `${DEMO_PREFIX} Кафе Централ ЕООД`,
    eik: "900000055",
    address: "гр. София, пл. Славейков 2",
    mol: "Николай Стоянов",
    phone: "0888 123 456",
    email: "central@demo.local",
    siteName: `${DEMO_PREFIX} Кафе Централ`,
    areaKey: "A",
    city: "София",
    monitoringPoints: 2,
  },
];

function assertDemoEiks(): void {
  for (const c of DEMO_CLIENTS) {
    if (!validateEik(c.eik)) {
      throw new Error(`Demo EIK invalid: ${c.eik} (${c.name})`);
    }
  }
}

async function main(): Promise<void> {
  assertDemoEiks();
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
        continue;
      }
      const id = createId();
      await prisma.area.create({ data: { id, name: area.name, isActive: true } });
      areaIdByKey.set(area.key, id);
      console.log(`created area ${area.name}`);
    }

    const userIdByEmail = new Map<string, string>();
    for (const user of DEMO_USERS) {
      const passwordHash = await hashPassword(user.password);
      const areaIds = user.areaKeys.map((k) => areaIdByKey.get(k)!);
      const existing = await prisma.user.findUnique({ where: { email: user.email } });
      let userId: string;
      if (existing) {
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            name: user.name,
            role: user.role,
            passwordHash,
            passwordChangedAt: new Date(),
            failedLoginCount: 0,
            lockedUntil: null,
            isActive: true,
            mustChangePassword: false,
          },
        });
        userId = existing.id;
        console.log(`reset demo user ${user.email}`);
      } else {
        userId = createId();
        await prisma.user.create({
          data: {
            id: userId,
            email: user.email,
            name: user.name,
            role: user.role,
            passwordHash,
            passwordChangedAt: new Date(),
            isActive: true,
            mustChangePassword: false,
          },
        });
        console.log(`created demo user ${user.email}`);
      }
      userIdByEmail.set(user.email, userId);

      await prisma.userArea.deleteMany({ where: { userId } });
      for (const areaId of areaIds) {
        await prisma.userArea.create({
          data: { id: createId(), userId, areaId },
        });
      }
    }

    await upsertRealCompanyProfile(prisma, "admin@demo.local");

    const siteType =
      (await prisma.siteType.findFirst({ orderBy: { name: "asc" } })) ??
      (await prisma.siteType.create({
        data: { id: createId(), name: "Ресторант", isActive: true },
      }));

    const fieldUserId = userIdByEmail.get("field@demo.local")!;
    const adminUserId = userIdByEmail.get("admin@demo.local")!;

    for (const row of DEMO_CLIENTS) {
      const clientData = {
        kind: ClientKind.COMPANY,
        name: row.name,
        nameNormalized: normalizeClientName(row.name),
        eik: row.eik,
        vatNumber: `BG${row.eik}`,
        registeredAddress: row.address,
        legalRepresentative: row.mol,
        phone: normalizePhone(row.phone),
        email: row.email,
        preferredPaymentMethod: PaymentMethod.BANK_TRANSFER,
        notes: NOTES_TAG,
        isActive: true,
      };

      let client = await prisma.client.findFirst({ where: { eik: row.eik } });
      if (client) {
        await prisma.client.update({ where: { id: client.id }, data: clientData });
        console.log(`updated demo client ${row.name}`);
      } else {
        client = await prisma.client.create({
          data: { id: createId(), ...clientData },
        });
        console.log(`created demo client ${row.name}`);
      }

      let site = await prisma.site.findFirst({
        where: { clientId: client.id, notes: NOTES_TAG },
      });
      if (!site) {
        site = await prisma.site.create({
          data: {
            id: createId(),
            clientId: client.id,
            areaId: areaIdByKey.get(row.areaKey)!,
            siteTypeId: siteType.id,
            name: row.siteName,
            address: row.address,
            latitude: row.city === "София" ? 42.6977 : row.city === "Пловдив" ? 42.1354 : 43.2141,
            longitude: row.city === "София" ? 23.3219 : row.city === "Пловдив" ? 24.7453 : 27.9147,
            monitoringPointsCount: row.monitoringPoints,
            status: SiteStatus.ACTIVE,
            notes: NOTES_TAG,
          },
        });
        console.log(`created demo site ${row.siteName}`);

        for (let i = 0; i < row.monitoringPoints; i++) {
          await prisma.monitoringPoint.create({
            data: {
              id: createId(),
              siteId: site.id,
              label: `Точка ${i + 1}`,
              location: i % 2 === 0 ? "Кухня" : "Склад",
              type: i % 3 === 0 ? MonitoringPointType.POT : MonitoringPointType.NEOT,
              active: true,
              createdById: adminUserId,
            },
          });
        }

        await prisma.subscription.create({
          data: {
            id: createId(),
            siteId: site.id,
            services: [ServiceType.INSECT_CONTROL, ServiceType.RODENT_CONTROL],
            frequency: SubscriptionFrequency.MONTHLY,
            rate: 85 + row.monitoringPoints * 5,
            rateIncludesVat: false,
            startDate: new Date("2026-01-01T00:00:00.000Z"),
            endDate: null,
            notes: NOTES_TAG,
          },
        });
      }

      const visitExists = await prisma.visit.findFirst({
        where: { siteId: site.id, notes: NOTES_TAG },
      });
      if (!visitExists) {
        const visitId = createId();
        const inFieldArea = row.areaKey === "A" || row.areaKey === "B";
        const leadId = inFieldArea ? fieldUserId : adminUserId;
        await runAppTransaction(prisma, async (tx) => {
          await tx.visit.create({
            data: {
              id: visitId,
              siteId: site.id,
              visitDate: new Date(),
              treatmentType: ServiceType.INSECT_CONTROL,
              chargedAmount: 90,
              rateIncludesVat: false,
              notes: NOTES_TAG,
              status: VisitStatus.ACTIVE,
              createdById: leadId,
              clientMutationId: createId(),
            },
          });
          await tx.visitEmployee.create({
            data: {
              id: createId(),
              visitId,
              userId: leadId,
              roleOnVisit: EmployeeRoleOnVisit.LEAD,
            },
          });
        });
        console.log(`created demo visit for ${row.siteName}`);
      }
    }

    console.log("demo seed complete");
    console.log("  admin@demo.local / DemoAdminPass1!");
    console.log("  office@demo.local / DemoOfficePass1!");
    console.log("  field@demo.local / DemoFieldPass1!");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
