import { ApiErrorSchema, ErrorCode, type ApiError } from "@ddcrm/shared";
import { toast } from "sonner";
import { queryClient } from "@/lib/query-client";

/**
 * Custom Orval mutator. Every generated hook goes through `apiFetch`.
 * - credentials: include (httpOnly cookies)
 * - same-origin `/api/...` (Vite proxy in dev, Caddy in prod)
 * - single-flight refresh on 401 (except login, logout, and refresh)
 */

export const API_BASE_URL: string = import.meta.env.VITE_API_URL ?? "";

/** Throwable that carries the shared `ApiError` shape + HTTP status (0 = network failure). */
export class ApiRequestError extends Error implements ApiError {
  readonly code: ErrorCode;
  readonly details?: unknown;
  readonly status: number;

  constructor(status: number, error: ApiError) {
    super(error.message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = error.code;
    this.details = error.details;
  }
}

export function isApiRequestError(value: unknown): value is ApiRequestError {
  return value instanceof ApiRequestError;
}

function codeFromStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
    case 422:
      return ErrorCode.VALIDATION_FAILED;
    case 401:
      return ErrorCode.UNAUTHENTICATED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 409:
      return ErrorCode.CONFLICT;
    case 429:
      return ErrorCode.TOO_MANY_REQUESTS;
    default:
      return ErrorCode.INTERNAL;
  }
}

/** Maps a non-2xx response (parsed body may be anything) to an `ApiRequestError`. */
export function mapErrorResponse(status: number, body: unknown): ApiRequestError {
  const parsed = ApiErrorSchema.safeParse(body);
  if (parsed.success) {
    return new ApiRequestError(status, parsed.data);
  }

  let message = `HTTP ${status}`;
  let details: unknown = undefined;
  if (typeof body === "object" && body !== null) {
    const record = body as Record<string, unknown>;
    if (typeof record.message === "string") {
      message = record.message;
    } else if (Array.isArray(record.message)) {
      message = record.message.join("; ");
      details = record.message;
    }
  }

  return new ApiRequestError(status, { code: codeFromStatus(status), message, details });
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  const text = await response.text();
  if (text === "") return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Login, logout, and the refresh call itself must not trigger another refresh. */
function skipsSessionRefresh(url: string): boolean {
  return /\/auth\/(?:login|logout|refresh)(?:\/|$|\?)/.test(url);
}

let refreshInFlight: Promise<boolean> | null = null;

/** Exported for tests — reset single-flight state between cases. */
export function resetRefreshState(): void {
  refreshInFlight = null;
}

async function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        return response.ok;
      } catch {
        return false;
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

function redirectToLogin(): void {
  queryClient.clear();
  const path = `${window.location.pathname}${window.location.search}`;
  const redirect = encodeURIComponent(path || "/");
  if (!window.location.pathname.startsWith("/login")) {
    window.location.assign(`/login?redirect=${redirect}`);
  }
}

/**
 * Orval (fetch client) calls `apiFetch(url, { method, body, signal, headers })` and expects
 * `{ data, status, headers }` back.
 */
export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  return apiFetchInternal(url, options, true, true);
}

/** Same as `apiFetch` without the error toast — for background work (offline sync). */
export async function apiFetchQuiet<T>(url: string, options: RequestInit = {}): Promise<T> {
  return apiFetchInternal(url, options, true, false);
}

async function apiFetchInternal<T>(
  url: string,
  options: RequestInit,
  allowRefresh: boolean,
  notify: boolean,
): Promise<T> {
  const body = options.body;
  const hasJsonBody = typeof body === "string";

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${url}`, {
      ...options,
      credentials: "include",
      headers: {
        Accept: "application/json",
        ...(hasJsonBody ? { "Content-Type": "application/json" } : {}),
        ...(options.headers as Record<string, string> | undefined),
      },
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
    const message = cause instanceof Error ? cause.message : "Network error";
    if (notify) notifyClientError(0, message);
    throw new ApiRequestError(0, {
      code: ErrorCode.INTERNAL,
      message,
    });
  }

  if (response.status === 401 && allowRefresh && !skipsSessionRefresh(url)) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return apiFetchInternal(url, options, false, notify);
    }
    redirectToLogin();
    throw mapErrorResponse(401, { code: ErrorCode.UNAUTHENTICATED, message: "Not signed in" });
  }

  const data = await readBody(response);

  if (!response.ok) {
    const error = mapErrorResponse(response.status, data);
    if (notify) notifyClientError(error.status, error.message);
    throw error;
  }

  return { data, status: response.status, headers: response.headers } as T;
}

export default apiFetch;

/** Red toast for all API and network failures (M1). */
function notifyClientError(status: number, message: string): void {
  if (status === 401) return;
  if (typeof document === "undefined") return;
  const text = message.trim() || (status > 0 ? `HTTP ${status}` : "Network error");
  toast.error(text, { id: "api-error", duration: 8000 });
}

export type ErrorType<_Error> = ApiRequestError;
export type BodyType<BodyData> = BodyData;
