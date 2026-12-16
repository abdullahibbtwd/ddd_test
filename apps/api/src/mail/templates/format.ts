/** Shared formatting for e-mail copy (the worker does not load i18next). */

export function money(value: string, currency = "EUR"): string {
  const symbol = currency === "EUR" ? "€" : currency;
  return `${Number(value).toFixed(2).replace(".", ",")} ${symbol}`;
}

/** "2026-12-31" -> "31.12.2026" */
export function bgDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** "Здравейте, Клиент ООД!" / "Здравейте!" */
export function greeting(name?: string | null): string {
  const trimmed = name?.trim();
  return trimmed ? `Здравейте, ${trimmed}!` : "Здравейте!";
}
