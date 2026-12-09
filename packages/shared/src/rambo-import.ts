import { z } from "zod";
import { collapseClientDisplayName, normalizeClientName } from "./clients";
import { validateEik, validateVatNumber } from "./eik";
import { normalizePhone } from "./phone";

/**
 * Clean messy client names from RamboBook imports by stripping trailing site
 * counters and punctuation such as ". (18)", " (2)", " 11", " - 2022", etc.
 */
export function cleanClientName(raw: string): string {
  const collapsed = collapseClientDisplayName(raw);
  if (!collapsed) return "";
  let cleaned = collapsed;
  for (;;) {
    const next = cleaned
      // Trailing parenthesized counter e.g. ". (18)", " (2)", "(34)."
      .replace(/[\s.,;:\-–—]*\(\s*\d+\s*\)[\s.,;:\-–—]*$/u, "")
      // Trailing separator + digits e.g. " - 2022", "- 11", ", 5", ". 3"
      .replace(/\s*[-–—,.;:]\s*\d+\s*$/u, "")
      // Trailing standalone digits after whitespace e.g. " 11"
      .replace(/\s+\d+\s*$/u, "")
      // Trailing stray punctuation left behind
      .replace(/[\s.,;:\-–—]+$/u, "")
      .trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned.length > 0 ? cleaned : collapsed;
}

/** Seeded / canonical site type names used as mapping targets. */
export const CANONICAL_SITE_TYPES = [
  "Ресторант",
  "Магазин",
  "Склад",
  "Хотел",
  "Училище",
  "Детска градина",
  "Производство",
  "Офис",
  "Друго",
] as const;

export type CanonicalSiteType = (typeof CANONICAL_SITE_TYPES)[number];

export const ImportBatchStatus = {
  DRY_RUN: "DRY_RUN",
  COMMITTED: "COMMITTED",
  ROLLED_BACK: "ROLLED_BACK",
} as const;

export const ImportBatchStatusSchema = z.enum([
  ImportBatchStatus.DRY_RUN,
  ImportBatchStatus.COMMITTED,
  ImportBatchStatus.ROLLED_BACK,
]);

export type ImportBatchStatus = z.infer<typeof ImportBatchStatusSchema>;

export const ImportEntityType = {
  CLIENT: "CLIENT",
  SITE: "SITE",
} as const;

export const ImportEntityTypeSchema = z.enum([
  ImportEntityType.CLIENT,
  ImportEntityType.SITE,
]);

export type ImportEntityType = z.infer<typeof ImportEntityTypeSchema>;

export const ImportResolution = {
  AUTO: "AUTO",
  MANUAL_REQUIRED: "MANUAL_REQUIRED",
  RESOLVED: "RESOLVED",
} as const;

export const ImportResolutionSchema = z.enum([
  ImportResolution.AUTO,
  ImportResolution.MANUAL_REQUIRED,
  ImportResolution.RESOLVED,
]);

export type ImportResolution = z.infer<typeof ImportResolutionSchema>;

export const ImportIssue = {
  MULTIPLE_AREAS: "MULTIPLE_AREAS",
  MISSING_EIK: "MISSING_EIK",
  INVALID_EIK: "INVALID_EIK",
  PHONE_EXTRACTED_FROM_NOTES: "PHONE_EXTRACTED_FROM_NOTES",
  UNMAPPED_SECTOR: "UNMAPPED_SECTOR",
  MISSING_AREA: "MISSING_AREA",
  MISSING_ADDRESS: "MISSING_ADDRESS",
  CLIENT_NOT_FOUND: "CLIENT_NOT_FOUND",
  DUPLICATE_EIK_IN_FILE: "DUPLICATE_EIK_IN_FILE",
  EXISTING_CLIENT: "EXISTING_CLIENT",
  EXISTING_SITE: "EXISTING_SITE",
} as const;

export type ImportIssue = (typeof ImportIssue)[keyof typeof ImportIssue];

export const ImportStatsSchema = z.object({
  clientsCreated: z.number().int().nonnegative(),
  clientsUpdated: z.number().int().nonnegative(),
  clientsSkipped: z.number().int().nonnegative(),
  sitesCreated: z.number().int().nonnegative(),
  sitesUpdated: z.number().int().nonnegative(),
  sitesSkipped: z.number().int().nonnegative(),
  reviewRows: z.number().int().nonnegative(),
  manualReviewRows: z.number().int().nonnegative(),
});

export type ImportStats = z.infer<typeof ImportStatsSchema>;

export const ImportBatchSummarySchema = z.object({
  id: z.uuid(),
  filename: z.string(),
  status: ImportBatchStatusSchema,
  createdAt: z.string().datetime(),
  stats: ImportStatsSchema,
});

export type ImportBatchSummary = z.infer<typeof ImportBatchSummarySchema>;

export const ImportReviewRowSchema = z.object({
  id: z.uuid(),
  batchId: z.uuid(),
  rowNumber: z.number().int().nonnegative(),
  entityType: ImportEntityTypeSchema,
  rawData: z.record(z.string(), z.unknown()),
  issue: z.string(),
  resolution: ImportResolutionSchema,
});

export type ImportReviewRow = z.infer<typeof ImportReviewRowSchema>;

export const ImportReviewListResponseSchema = z.object({
  items: z.array(ImportReviewRowSchema),
  total: z.number().int().nonnegative(),
});

export type ImportReviewListResponse = z.infer<typeof ImportReviewListResponseSchema>;

export const ResolveImportReviewBodySchema = z
  .object({
    clientId: z.uuid().optional(),
    /** Create a new client from the review row's raw_data (optionally with eik/name overrides). */
    createClient: z.boolean().optional(),
    eik: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === "" ? undefined : v)),
    name: z
      .string()
      .trim()
      .optional()
      .transform((v) => (v === "" ? undefined : v)),
    areaId: z.uuid().optional(),
    siteTypeId: z.uuid().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.createClient && value.clientId) {
      ctx.addIssue({
        code: "custom",
        message: "Provide either clientId or createClient, not both",
      });
    }
  });

export type ResolveImportReviewBody = z.infer<typeof ResolveImportReviewBodySchema>;

export const ResolveImportReviewResponseSchema = z.object({
  review: ImportReviewRowSchema,
  clientId: z.uuid().nullable(),
  siteId: z.uuid().nullable(),
});

export type ResolveImportReviewResponse = z.infer<
  typeof ResolveImportReviewResponseSchema
>;

/** Strip BG/VAT prefix, keep digits only, trim. */
export function normalizeImportEik(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase().replace(/\s+/g, "");
  const withoutBg = upper.startsWith("BG") ? upper.slice(2) : upper;
  const digits = withoutBg.replace(/\D/g, "");
  return digits.length > 0 ? digits : null;
}

/** Derive VAT number when the source cell looked like BGxxxxxxxxx. */
export function deriveVatFromRawEik(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim().toUpperCase().replace(/\s+/g, "");
  if (!trimmed.startsWith("BG")) return null;
  return validateVatNumber(trimmed) ? trimmed : null;
}

/**
 * Bulgarian phone patterns commonly dumped into free-text notes.
 * Tries candidates with normalizePhone and returns the first valid E.164.
 */
export function extractPhoneFromNotes(notes: string | null | undefined): string | null {
  if (!notes) return null;
  const patterns = [
    /(?:\+359|00359|0)[\s./-]*\d(?:[\s./-]*\d){7,10}/g,
    /(?:\+?\d[\s./-]*){8,15}/g,
  ];
  for (const pattern of patterns) {
    const matches = notes.match(pattern) ?? [];
    for (const match of matches) {
      try {
        return normalizePhone(match.replace(/[./]/g, " "));
      } catch {
        // try next candidate
      }
    }
  }
  return null;
}

export type SplitAreasResult = {
  primary: string | null;
  extra: string[];
  note: string | null;
};

/** Split "Район" on semicolons; first area wins, extras become a note. */
export function splitAreas(raw: string | null | undefined): SplitAreasResult {
  if (raw == null) return { primary: null, extra: [], note: null };
  const parts = String(raw)
    .split(";")
    .map((p) => p.trim().replace(/\s+/g, " "))
    .filter((p) => p.length > 0);
  if (parts.length === 0) return { primary: null, extra: [], note: null };
  if (parts.length === 1) return { primary: parts[0]!, extra: [], note: null };
  const [primary, ...extra] = parts;
  return {
    primary: primary!,
    extra,
    note: `Допълнителни райони от импорт: ${extra.join(", ")}`,
  };
}

/** Lowercase + collapse for sector alias lookup. */
function normalizeSectorKey(value: string): string {
  return value
    .toLocaleLowerCase("bg")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Map Bulgarian "Сектор" labels onto seeded SiteType names.
 * Takes the first segment when the cell lists multiple sectors.
 */
const SECTOR_ALIASES: Record<string, CanonicalSiteType> = {
  ресторант: "Ресторант",
  дюнер: "Ресторант",
  бар: "Ресторант",
  бистро: "Ресторант",
  бирария: "Ресторант",
  механа: "Ресторант",
  пица: "Ресторант",
  "пиц пица": "Ресторант",
  "пица на пещ": "Ресторант",
  "бързо хранене": "Ресторант",
  гостилница: "Ресторант",
  кафе: "Ресторант",
  "кафе клуб": "Ресторант",
  "кафе-аперитив": "Ресторант",
  кафетария: "Ресторант",
  сладкарница: "Ресторант",
  пекарна: "Ресторант",
  баничарница: "Ресторант",
  бургер: "Ресторант",
  гирос: "Ресторант",
  скара: "Ресторант",
  суши: "Ресторант",
  "суши бар": "Ресторант",
  паста: "Ресторант",
  палачинка: "Ресторант",
  "бар гофрета": "Ресторант",
  "наргале бар": "Ресторант",
  "китайска храна": "Ресторант",
  "китайски ресторант": "Ресторант",
  "музей ракия": "Ресторант",
  магазин: "Магазин",
  "хранителни стоки": "Магазин",
  "плод и зеленчук": "Магазин",
  "месарски магазин": "Магазин",
  "кулинарен магазин": "Магазин",
  "магазин за вино": "Магазин",
  "магазин за бонбони": "Магазин",
  "магазин за сладолед": "Магазин",
  "фермерски магазин": "Магазин",
  зоомагазин: "Магазин",
  "детски магазин": "Магазин",
  лафка: "Магазин",
  "алкохол и цигари": "Магазин",
  "турски стоки": "Магазин",
  млекарница: "Магазин",
  склад: "Склад",
  "складова база": "Склад",
  хотел: "Хотел",
  "къща за гости": "Хотел",
  училище: "Училище",
  "детска градина": "Детска градина",
  "детска ясла": "Детска градина",
  "детски център": "Детска градина",
  офис: "Офис",
  рецепция: "Офис",
  студио: "Офис",
  производство: "Производство",
  "сладкарски цех": "Производство",
  "сладкарски изделия": "Производство",
  месокомбинат: "Производство",
  "цех за сандвичи": "Производство",
  "кухня майка": "Производство",
  болница: "Друго",
  фитнес: "Друго",
  "фризьорски салон": "Друго",
  "игрална зала": "Друго",
  "зала за събития": "Друго",
  "зала за танци": "Друго",
  вход: "Друго",
  дом: "Друго",
  каравана: "Друго",
  "ин бет": "Друго",
  бензиностанция: "Друго",
};

export type MapSectorResult = {
  siteTypeName: CanonicalSiteType;
  unmapped: boolean;
  sourceSector: string | null;
};

export function mapSectorToSiteType(raw: string | null | undefined): MapSectorResult {
  if (raw == null || !String(raw).trim()) {
    return { siteTypeName: "Друго", unmapped: true, sourceSector: null };
  }
  const sourceSector = String(raw).trim();
  // Prefer the first sector when the cell lists several ("A, B").
  const first = sourceSector.split(",")[0]!.trim();
  const key = normalizeSectorKey(first);
  const mapped = SECTOR_ALIASES[key];
  if (mapped) {
    return { siteTypeName: mapped, unmapped: false, sourceSector };
  }
  // Fuzzy: if any alias is a substring of the key (or vice versa), use it.
  for (const [alias, type] of Object.entries(SECTOR_ALIASES)) {
    if (key.includes(alias) || alias.includes(key)) {
      return { siteTypeName: type, unmapped: false, sourceSector };
    }
  }
  return { siteTypeName: "Друго", unmapped: true, sourceSector };
}

export function clientDedupeKey(eik: string | null, name: string): string {
  if (eik) return `eik:${eik}`;
  return `name:${normalizeClientName(name)}`;
}

/** Resolve a phone: prefer explicit column, else extract from notes. */
export function resolveImportPhone(
  phoneColumn: string | null | undefined,
  notes: string | null | undefined,
): { phone: string | null; extractedFromNotes: boolean } {
  const raw = phoneColumn?.trim() || null;
  if (raw) {
    try {
      return { phone: normalizePhone(raw), extractedFromNotes: false };
    } catch {
      // fall through to notes
    }
  }
  const fromNotes = extractPhoneFromNotes(notes);
  if (fromNotes) return { phone: fromNotes, extractedFromNotes: true };
  return { phone: null, extractedFromNotes: false };
}

export function isUsableImportEik(eik: string | null): {
  usable: boolean;
  validChecksum: boolean;
} {
  if (!eik) return { usable: false, validChecksum: false };
  if (!/^\d{9}$|^\d{13}$/.test(eik)) return { usable: false, validChecksum: false };
  return { usable: true, validChecksum: validateEik(eik) };
}
