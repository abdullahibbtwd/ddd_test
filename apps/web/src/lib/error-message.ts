import { ErrorCode } from "@ddcrm/shared";
import type { TFunction } from "i18next";
import { isApiRequestError } from "@/api/mutator";

const KNOWN = new Set<string>(Object.values(ErrorCode));

export function translateApiError(
  t: TFunction<"errors">,
  code: string,
): string {
  if (KNOWN.has(code)) {
    return t(code as keyof typeof ErrorCode);
  }
  return t("unknown");
}

/**
 * Extract field-level validation errors from API error details
 * (shape: `Array<{ path: string; message: string }>` from ZodValidationException / AppException).
 */
export function extractValidationFieldErrors(err: unknown): Record<string, string> {
  if (!isApiRequestError(err) || !Array.isArray(err.details)) return {};
  const result: Record<string, string> = {};
  for (const item of err.details) {
    if (
      item != null &&
      typeof item === "object" &&
      typeof (item as { path?: unknown }).path === "string" &&
      typeof (item as { message?: unknown }).message === "string"
    ) {
      const path = (item as { path: string }).path.trim();
      const message = (item as { message: string }).message.trim();
      if (path && message && !(path in result)) {
        result[path] = message;
      }
    }
  }
  return result;
}
