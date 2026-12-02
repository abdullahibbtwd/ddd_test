/**
 * Monitoring-points count input (D15).
 *
 * The field is a text input with a numeric keypad (`inputMode="numeric"`), not
 * `type="number"`: a number input starting at "0" makes typing "5" produce "05"
 * which then sticks. Here digits only are kept and leading zeros are dropped,
 * while a lone "0" stays valid and an empty field stays empty.
 */
export function normalizePointsInput(raw: string): string {
  const digits = raw.replace(/\D+/g, "");
  if (digits === "") return "";
  const trimmed = digits.replace(/^0+(?=\d)/, "");
  return trimmed.slice(0, 6);
}

/** Empty → null (not sent); otherwise a non-negative integer (0 is allowed). */
export function parsePointsInput(value: string): number | null {
  const normalized = normalizePointsInput(value);
  if (normalized === "") return null;
  return Number.parseInt(normalized, 10);
}
