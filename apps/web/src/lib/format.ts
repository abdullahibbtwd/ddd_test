import { CURRENCY } from "@ddcrm/shared";

const NBSP = "\u00A0";

/** Formats integer stotinki as "1 250,00 лв" (bg grouping with NBSP, comma decimals). */
export function formatLv(stotinki: number): string {
  const sign = stotinki < 0 ? "-" : "";
  const abs = Math.abs(stotinki);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const cents = (abs % 100).toString().padStart(2, "0");
  return `${sign}${whole},${cents}${NBSP}лв`;
}

const moneyFormatter = new Intl.NumberFormat("bg-BG", {
  style: "currency",
  currency: CURRENCY,
  currencyDisplay: "symbol",
});

/** Formats a decimal amount in EUR with bg-BG grouping (use with `.num` for tabular figures). */
export function formatMoney(amount: number): string {
  return moneyFormatter.format(amount);
}

const currencyPartsFormatter = new Intl.NumberFormat("bg-BG", {
  style: "currency",
  currency: CURRENCY,
  currencyDisplay: "symbol",
});

function currencySuffix(): string {
  const parts = currencyPartsFormatter.formatToParts(0);
  const currency = parts.find((p) => p.type === "currency")?.value ?? CURRENCY;
  return `${NBSP}${currency}`;
}

/** Dual-scale money: bold major + muted decimals/currency for dashboard craft. */
export function formatMoneyParts(amount: number): {
  major: string;
  minor: string;
  sign: string;
} {
  const sign = amount < 0 ? "−" : "";
  const abs = Math.abs(amount);
  const [intPart, fracPart = "00"] = abs.toFixed(2).split(".");
  const major = Number(intPart)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return {
    sign,
    major,
    minor: `,${fracPart}${currencySuffix()}`,
  };
}

/** Formats 'YYYY-MM-DD' as дд.мм.гггг in the Sofia calendar sense (no timezone shift). */
export function formatIsoDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Formats 'YYYY-MM-DD' as dd/mm/yyyy for editable date inputs. */
export function isoToInputDate(isoDate: string): string {
  const m = ISO_DATE_RE.exec(isoDate);
  if (!m) return "";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Parses typed dates (dd/mm/yyyy, dd.mm.yyyy, d/m/yy, …) into 'YYYY-MM-DD'.
 * Returns null when the text is empty/incomplete/invalid.
 */
export function parseInputDate(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const iso = ISO_DATE_RE.exec(trimmed);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return trimmed;
  }

  const parts = trimmed.split(/[/.\-]/).map((p) => p.trim());
  if (parts.length !== 3) return null;
  const [dRaw, mRaw, yRaw] = parts;
  if (!dRaw || !mRaw || !yRaw) return null;
  if (!/^\d{1,2}$/.test(dRaw) || !/^\d{1,2}$/.test(mRaw) || !/^\d{2,4}$/.test(yRaw)) {
    return null;
  }

  let year = Number(yRaw);
  if (yRaw.length === 2) {
    year += year >= 70 ? 1900 : 2000;
  }
  const month = Number(mRaw);
  const day = Number(dRaw);
  if (!isValidCalendarDate(year, month, day)) return null;

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Keeps only digits and inserts `/` separators while typing (dd/mm/yyyy). */
export function maskInputDate(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}
