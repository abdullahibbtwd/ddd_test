import {
  createId,
  ErrorCode,
  ImportBatchStatus,
  Role,
  extractPhoneFromNotes,
  splitAreas,
} from "@ddcrm/shared";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import { ImportService } from "../src/import/import.service";
import { PrismaService } from "../src/prisma/prisma.service";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";

const password = "correct-horse-battery";
const EIK_A = "175074752";
const EIK_B = "831641791";

function getSetCookie(res: { headers: Record<string, unknown> }): string[] {
  const raw = res.headers["set-cookie"];
  if (!raw) return [];
  return Array.isArray(raw) ? (raw as string[]) : [String(raw)];
}

async function login(
  ctx: AuthTestContext,
  email: string,
): Promise<Record<string, string>> {
  const res = await ctx.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { origin: "http://localhost:5173" },
    payload: { email, password },
  });
  expect(res.statusCode).toBe(200);
  return parseCookies(getSetCookie(res));
}

async function buildMockWorkbook(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  const firms = wb.addWorksheet("Уникални фирми");
  firms.addRow([
    "№",
    "Фирма (име)",
    "Сектор(и)",
    "Адрес на фирмата",
    "ЕИК / БУЛСТАТ",
    "Лице(а) за контакт",
    "Телефон(и)",
    "Имейл",
    "Брой обекти",
    "Район(и)",
  ]);
  firms.addRow([
    1,
    "Тест Ресторант ЕООД",
    "Ресторант",
    "ул. Тестова 1, София",
    `BG${EIK_A}`,
    "Иван Иванов",
    "0888123456",
    "test@example.com",
    2,
    "Лозенец",
  ]);
  firms.addRow([
    2,
    "Тест Дюнер ООД",
    "Дюнер",
    "ул. Втора 2, София",
    EIK_B,
    "Петър Петров",
    null,
    null,
    1,
    "Овча купел",
  ]);
  firms.addRow([
    3,
    "Фирма Без ЕИК",
    "Магазин",
    "ул. Трета 3",
    null,
    null,
    null,
    null,
    1,
    "Център",
  ]);

  const sites = wb.addWorksheet("Фирми и контакти");
  sites.addRow([
    "№",
    "Фирма (име)",
    "Сектор / вид обект",
    "Адрес на фирмата",
    "Адрес на обекта",
    "ЕИК / БУЛСТАТ",
    "Лице за контакт (МОЛ)",
    "Телефон",
    "Имейл",
    "Район",
    "Бележка (оригинален текст)",
  ]);
  sites.addRow([
    1,
    "Тест Ресторант ( 1 )",
    "Ресторант",
    "ул. Тестова 1, София",
    "ул. Обект 10, София",
    `BG${EIK_A}`,
    "Иван Иванов",
    null,
    null,
    "Овча купел;Лозенец",
    "Минава се два пъти. Тел 0888999000",
  ]);
  sites.addRow([
    2,
    "Тест Ресторант ( 2 )",
    "Ресторант",
    "ул. Тестова 1, София",
    "ул. Обект 20, София",
    `BG${EIK_A}`,
    "Иван Иванов",
    "02 980 1234",
    null,
    "Лозенец",
    "Оригинална бележка",
  ]);
  sites.addRow([
    3,
    "Тест Дюнер",
    "Дюнер",
    "ул. Втора 2, София",
    "ул. Дюнер 5, София",
    EIK_B,
    "Петър Петров",
    null,
    null,
    "Овча купел",
    null,
  ]);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

describe("rambo import phase 1", () => {
  let ctx: AuthTestContext;
  let imports: ImportService;
  let adminCookies: Record<string, string>;
  let officeCookies: Record<string, string>;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
    imports = ctx.app.get(ImportService);
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();

    for (const name of [
      "Ресторант",
      "Магазин",
      "Склад",
      "Хотел",
      "Училище",
      "Детска градина",
      "Производство",
      "Офис",
      "Друго",
    ]) {
      await ctx.db.prisma.siteType.create({
        data: { id: createId(), name, isActive: true },
      });
    }

    async function user(email: string, role: Role) {
      await ctx.db.prisma.user.create({
        data: {
          id: createId(),
          email,
          name: email,
          role,
          passwordHash: await hashPassword(password),
          passwordChangedAt: new Date(),
          mustChangePassword: false,
        },
      });
      return login(ctx, email);
    }

    adminCookies = await user("import-admin@example.com", Role.ADMIN);
    officeCookies = await user("import-office@example.com", Role.OFFICE);
  });

  it("cleansing helpers: phone from notes + area split", () => {
    expect(extractPhoneFromNotes("Обади се на 0888 123 456")).toBe("+359888123456");
    expect(splitAreas("Овча купел;Лозенец").primary).toBe("Овча купел");
    expect(splitAreas("Овча купел;Лозенец").extra).toEqual(["Лозенец"]);
  });

  it("OFFICE cannot call import endpoints", async () => {
    const res = await ctx.inject({
      method: "POST",
      url: `/api/import/rambo/${createId()}/commit`,
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(officeCookies),
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("dry-run → commit → delete batch cascades clients/sites", async () => {
    const xlsx = await buildMockWorkbook();
    const summary = await imports.dryRun(xlsx, "mock.xlsx");

    expect(summary.status).toBe(ImportBatchStatus.DRY_RUN);
    expect(summary.stats.clientsCreated).toBe(2);
    expect(summary.stats.sitesCreated).toBe(3);
    expect(summary.stats.manualReviewRows).toBeGreaterThanOrEqual(1);

    const csv = await imports.buildReviewCsv(summary.id);
    expect(csv).toContain("MISSING_EIK");
    expect(csv).toContain("MULTIPLE_AREAS");
    expect(csv).toContain("PHONE_EXTRACTED_FROM_NOTES");

    // Dry-run must not insert domain rows.
    expect(await ctx.db.prisma.client.count()).toBe(0);
    expect(await ctx.db.prisma.site.count()).toBe(0);

    const committed = await imports.commit(summary.id);
    expect(committed.status).toBe(ImportBatchStatus.COMMITTED);
    expect(committed.stats.clientsCreated).toBe(2);
    expect(committed.stats.sitesCreated).toBe(3);

    expect(
      await ctx.db.prisma.client.count({ where: { importBatchId: summary.id } }),
    ).toBe(2);
    expect(
      await ctx.db.prisma.site.count({ where: { importBatchId: summary.id } }),
    ).toBe(3);

    // Multi-area site should note the extras; phone extracted into contactPhone.
    const multi = await ctx.db.prisma.site.findFirst({
      where: { address: { contains: "Обект 10" } },
    });
    expect(multi?.notes).toContain("Допълнителни райони");
    expect(multi?.contactPhone).toBe("+359888999000");

    // Delete batch → cascade removes imported clients/sites (pre_delete trigger).
    await ctx.db.prisma.importBatch.delete({ where: { id: summary.id } });
    expect(
      await ctx.db.prisma.client.count({ where: { importBatchId: summary.id } }),
    ).toBe(0);
    expect(
      await ctx.db.prisma.site.count({ where: { importBatchId: summary.id } }),
    ).toBe(0);
    expect(await ctx.db.prisma.client.count()).toBe(0);
    expect(await ctx.db.prisma.site.count()).toBe(0);
  });

  it("HTTP rollback clears imported rows and marks ROLLED_BACK", async () => {
    const xlsx = await buildMockWorkbook();
    const dry = await imports.dryRun(xlsx, "mock.xlsx");
    await imports.commit(dry.id);

    const rollbackRes = await ctx.inject({
      method: "POST",
      url: `/api/import/rambo/${dry.id}/rollback`,
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(adminCookies),
      },
    });
    expect([200, 201]).toContain(rollbackRes.statusCode);
    expect(rollbackRes.json().status).toBe(ImportBatchStatus.ROLLED_BACK);
    expect(
      await ctx.db.prisma.client.count({ where: { importBatchId: dry.id } }),
    ).toBe(0);
    expect(
      await ctx.db.prisma.site.count({ where: { importBatchId: dry.id } }),
    ).toBe(0);
    expect(await ctx.app.get(PrismaService).importBatch.findUnique({ where: { id: dry.id } }))
      .not.toBeNull();
  });

  it("rejects commit for unknown batch", async () => {
    const res = await ctx.inject({
      method: "POST",
      url: `/api/import/rambo/${createId()}/commit`,
      headers: {
        origin: "http://localhost:5173",
        cookie: cookieHeader(adminCookies),
      },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe(ErrorCode.NOT_FOUND);
  });
});
