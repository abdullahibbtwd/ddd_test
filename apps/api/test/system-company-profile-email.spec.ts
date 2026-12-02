import { Role } from "@ddcrm/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password";
import {
  cookieHeader,
  parseCookies,
  startAuthTestApp,
  stopAuthTestApp,
  type AuthTestContext,
} from "./helpers/auth-app";

const SYSTEM_EMAIL = "system-company-profile@ddcrm.local";
const password = "correct-horse-battery";

describe("system company profile email (Zod list serialization)", () => {
  let ctx: AuthTestContext;

  beforeAll(async () => {
    ctx = await startAuthTestApp();
  }, 180_000);

  afterAll(async () => {
    if (ctx) await stopAuthTestApp(ctx);
  });

  beforeEach(async () => {
    await ctx.db.resetDb();
  });

  it("GET /api/users serializes bootstrap actor email (no ZodSerializationException)", async () => {
    const seed = await ctx.db.prisma.user.findUnique({
      where: { id: "00000000-0000-7000-8000-0000000000c1" },
      select: { email: true, isActive: true },
    });
    expect(seed?.email).toBe(SYSTEM_EMAIL);
    expect(seed?.isActive).toBe(false);

    await ctx.db.prisma.user.create({
      data: {
        id: "00000000-0000-7000-8000-0000000000aa",
        email: "list-admin@example.com",
        name: "List Admin",
        role: Role.ADMIN,
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        mustChangePassword: false,
        isActive: true,
      },
    });

    const login = await ctx.inject({
      method: "POST",
      url: "/api/auth/login",
      headers: { origin: "http://localhost:5173" },
      payload: { email: "list-admin@example.com", password },
    });
    expect(login.statusCode).toBe(200);
    const cookies = parseCookies(login.headers["set-cookie"]);

    const list = await ctx.inject({
      method: "GET",
      url: "/api/users",
      headers: { cookie: cookieHeader(cookies) },
    });
    expect(list.statusCode).toBe(200);
    const items = list.json().items as Array<{ email: string }>;
    expect(items.some((u) => u.email === SYSTEM_EMAIL)).toBe(true);
  });
});
