import ExcelJS from "exceljs";

export const CLIENTS_SHEET_NAME = "Уникални фирми";
export const SITES_SHEET_NAME = "Фирми и контакти";

const CLIENT_COLUMNS = [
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
] as const;

const SITE_COLUMNS = [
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
] as const;

export type RamboFirmRow = {
  rowNumber: number;
  firmName: string;
  sectors: string | null;
  firmAddress: string | null;
  eikRaw: string | null;
  contactPersons: string | null;
  phones: string | null;
  email: string | null;
  siteCount: string | null;
  areas: string | null;
};

export type RamboSiteRow = {
  rowNumber: number;
  firmName: string;
  sector: string | null;
  firmAddress: string | null;
  siteAddress: string | null;
  eikRaw: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  area: string | null;
  notes: string | null;
};

export type ParsedRamboWorkbook = {
  firms: RamboFirmRow[];
  sites: RamboSiteRow[];
};

/** Flatten ExcelJS cell values (rich text, formulas → result, hyperlinks). */
export function cellToString(value: ExcelJS.CellValue | null | undefined): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value).trim();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("").trim();
    }
    if ("text" in value && typeof (value as { text?: unknown }).text === "string") {
      return (value as { text: string }).text.trim();
    }
    if ("result" in value) {
      return cellToString((value as { result: ExcelJS.CellValue }).result);
    }
    if ("formula" in value) {
      const withResult = value as { result?: ExcelJS.CellValue };
      if (withResult.result !== undefined) return cellToString(withResult.result);
    }
    if ("hyperlink" in value && "text" in value) {
      return cellToString((value as { text: ExcelJS.CellValue }).text);
    }
    if ("error" in value) return "";
  }
  return String(value).trim();
}

function nullIfEmpty(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function headerMap(sheet: ExcelJS.Worksheet): Map<string, number> {
  const map = new Map<string, number>();
  const headerRow = sheet.getRow(1);
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const header = cellToString(cell.value);
    if (header) map.set(header, colNumber);
  });
  return map;
}

function requireColumns(
  map: Map<string, number>,
  columns: readonly string[],
  sheetName: string,
): Map<string, number> {
  const missing = columns.filter((col) => !map.has(col));
  if (missing.length > 0) {
    throw new Error(
      `Sheet "${sheetName}" is missing columns: ${missing.join(", ")}`,
    );
  }
  return map;
}

function readCell(
  row: ExcelJS.Row,
  columns: Map<string, number>,
  header: string,
): string {
  const col = columns.get(header);
  if (col == null) return "";
  return cellToString(row.getCell(col).value);
}

function parseFirmsSheet(sheet: ExcelJS.Worksheet): RamboFirmRow[] {
  const columns = requireColumns(headerMap(sheet), CLIENT_COLUMNS, CLIENTS_SHEET_NAME);
  const rows: RamboFirmRow[] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const firmName = readCell(row, columns, "Фирма (име)");
    if (!firmName) return;
    rows.push({
      rowNumber,
      firmName,
      sectors: nullIfEmpty(readCell(row, columns, "Сектор(и)")),
      firmAddress: nullIfEmpty(readCell(row, columns, "Адрес на фирмата")),
      eikRaw: nullIfEmpty(readCell(row, columns, "ЕИК / БУЛСТАТ")),
      contactPersons: nullIfEmpty(readCell(row, columns, "Лице(а) за контакт")),
      phones: nullIfEmpty(readCell(row, columns, "Телефон(и)")),
      email: nullIfEmpty(readCell(row, columns, "Имейл")),
      siteCount: nullIfEmpty(readCell(row, columns, "Брой обекти")),
      areas: nullIfEmpty(readCell(row, columns, "Район(и)")),
    });
  });

  return rows;
}

function parseSitesSheet(sheet: ExcelJS.Worksheet): RamboSiteRow[] {
  const columns = requireColumns(headerMap(sheet), SITE_COLUMNS, SITES_SHEET_NAME);
  const rows: RamboSiteRow[] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const firmName = readCell(row, columns, "Фирма (име)");
    if (!firmName) return;
    rows.push({
      rowNumber,
      firmName,
      sector: nullIfEmpty(readCell(row, columns, "Сектор / вид обект")),
      firmAddress: nullIfEmpty(readCell(row, columns, "Адрес на фирмата")),
      siteAddress: nullIfEmpty(readCell(row, columns, "Адрес на обекта")),
      eikRaw: nullIfEmpty(readCell(row, columns, "ЕИК / БУЛСТАТ")),
      contactPerson: nullIfEmpty(readCell(row, columns, "Лице за контакт (МОЛ)")),
      phone: nullIfEmpty(readCell(row, columns, "Телефон")),
      email: nullIfEmpty(readCell(row, columns, "Имейл")),
      area: nullIfEmpty(readCell(row, columns, "Район")),
      notes: nullIfEmpty(readCell(row, columns, "Бележка (оригинален текст)")),
    });
  });

  return rows;
}

async function loadWorkbook(source: Buffer | string): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  if (typeof source === "string") {
    await workbook.xlsx.readFile(source);
  } else {
    // exceljs typings accept Buffer-like streams / ArrayBuffer
    await workbook.xlsx.load(source as unknown as ExcelJS.Buffer);
  }
  return workbook;
}

export async function parseRamboWorkbook(
  source: Buffer | string,
): Promise<ParsedRamboWorkbook> {
  const workbook = await loadWorkbook(source);
  const firmsSheet = workbook.getWorksheet(CLIENTS_SHEET_NAME);
  const sitesSheet = workbook.getWorksheet(SITES_SHEET_NAME);

  if (!firmsSheet) {
    throw new Error(`Missing sheet "${CLIENTS_SHEET_NAME}"`);
  }
  if (!sitesSheet) {
    throw new Error(`Missing sheet "${SITES_SHEET_NAME}"`);
  }

  return {
    firms: parseFirmsSheet(firmsSheet),
    sites: parseSitesSheet(sitesSheet),
  };
}
