import type { FastifyReply } from "fastify";

export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";

export const ACCESS_COOKIE_PATH = "/api";
export const REFRESH_COOKIE_PATH = "/api/auth";

/**
 * Persistent refresh-cookie lifetime. Browsers cap Max-Age at about 400 days;
 * each successful login or refresh sets the cookie again, so a browser that
 * is used stays signed in. Omitting maxAge would drop the cookie when the
 * browser or home-screen app closes. The server does not expire the session.
 */
export const REFRESH_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

export type CookieEnv = {
  isProduction: boolean;
  accessTokenTtlSeconds: number;
};

function baseOptions(isProduction: boolean) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: isProduction,
    path: ACCESS_COOKIE_PATH,
  };
}

export function setAuthCookies(
  reply: FastifyReply,
  tokens: { accessToken: string; refreshToken: string },
  env: CookieEnv,
): void {
  reply.setCookie(ACCESS_COOKIE, tokens.accessToken, {
    ...baseOptions(env.isProduction),
    path: ACCESS_COOKIE_PATH,
    maxAge: env.accessTokenTtlSeconds,
  });
  reply.setCookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseOptions(env.isProduction),
    path: REFRESH_COOKIE_PATH,
    maxAge: REFRESH_COOKIE_MAX_AGE_SECONDS,
  });
}

export function clearAuthCookies(reply: FastifyReply, env: { isProduction: boolean }): void {
  reply.clearCookie(ACCESS_COOKIE, {
    ...baseOptions(env.isProduction),
    path: ACCESS_COOKIE_PATH,
  });
  reply.clearCookie(REFRESH_COOKIE, {
    ...baseOptions(env.isProduction),
    path: REFRESH_COOKIE_PATH,
  });
}
