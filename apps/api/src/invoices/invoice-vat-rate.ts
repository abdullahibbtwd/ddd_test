import { ErrorCode, isValidVatRate } from "@ddcrm/shared";
import { AppException } from "../common/errors/app.exception";

/**
 * D8: only the allowed Bulgarian VAT rates (0 / 9 / 20) may be stored on a line.
 * Throws 422 INVALID_VAT_RATE with `{ lineIndex, rate }` for the first offender.
 */
export function assertValidVatRates(lines: ReadonlyArray<{ vatRate: string }> | undefined): void {
  if (!lines) return;
  lines.forEach((line, lineIndex) => {
    if (!isValidVatRate(line.vatRate)) {
      throw new AppException(
        ErrorCode.INVALID_VAT_RATE,
        `VAT rate must be one of 0, 9 or 20 (line ${lineIndex + 1})`,
        { lineIndex, rate: line.vatRate },
      );
    }
  });
}
