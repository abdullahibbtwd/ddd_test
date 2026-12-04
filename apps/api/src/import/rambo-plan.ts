import {
  ImportEntityType,
  ImportIssue,
  ImportResolution,
  clientDedupeKey,
  collapseClientDisplayName,
  deriveVatFromRawEik,
  isUsableImportEik,
  mapSectorToSiteType,
  normalizeImportEik,
  resolveImportPhone,
  splitAreas,
  type ImportStats,
} from "@ddcrm/shared";
import { z } from "zod";
import type { RamboFirmRow, RamboSiteRow } from "./rambo-workbook";

const NOTES_MAX = 2000;
const UNKNOWN_AREA = "Неизвестен район";

export type PlannedClient = {
  key: string;
  eik: string | null;
  vatNumber: string | null;
  name: string;
  registeredAddress: string | null;
  legalRepresentative: string | null;
  phone: string | null;
  email: string | null;
  sourceRowNumber: number;
};

export type PlannedSite = {
  clientKey: string;
  clientEik: string | null;
  name: string;
  address: string;
  areaName: string;
  siteTypeName: string;
  contactPerson: string | null;
  contactPhone: string | null;
  notes: string | null;
  sourceRowNumber: number;
};

export type ReviewDraft = {
  rowNumber: number;
  entityType: "CLIENT" | "SITE";
  rawData: Record<string, unknown>;
  issue: string;
  resolution: "AUTO" | "MANUAL_REQUIRED";
};

export type ImportPlan = {
  clients: PlannedClient[];
  sites: PlannedSite[];
  reviews: ReviewDraft[];
  stats: ImportStats;
};

export type ExistingImportIndex = {
  eiks: Set<string>;
  siteAddressesByEik: Map<string, Set<string>>;
};

function emptyStats(): ImportStats {
  return {
    clientsCreated: 0,
    clientsUpdated: 0,
    clientsSkipped: 0,
    sitesCreated: 0,
    sitesUpdated: 0,
    sitesSkipped: 0,
    reviewRows: 0,
    manualReviewRows: 0,
  };
}

function sanitizeEmail(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = z.string().email().safeParse(trimmed);
  return parsed.success ? trimmed : null;
}

function truncateNotes(value: string | null): string | null {
  if (value == null) return null;
  if (value.length <= NOTES_MAX) return value;
  return value.slice(0, NOTES_MAX);
}

function joinNotes(...parts: Array<string | null | undefined>): string | null {
  const joined = parts
    .map((p) => (p == null ? "" : String(p).trim()))
    .filter((p) => p.length > 0)
    .join("\n");
  return truncateNotes(joined.length > 0 ? joined : null);
}

function firmRawData(row: RamboFirmRow): Record<string, unknown> {
  return {
    firmName: row.firmName,
    sectors: row.sectors,
    firmAddress: row.firmAddress,
    eikRaw: row.eikRaw,
    contactPersons: row.contactPersons,
    phones: row.phones,
    email: row.email,
    siteCount: row.siteCount,
    areas: row.areas,
  };
}

function siteRawData(row: RamboSiteRow): Record<string, unknown> {
  return {
    firmName: row.firmName,
    sector: row.sector,
    firmAddress: row.firmAddress,
    siteAddress: row.siteAddress,
    eikRaw: row.eikRaw,
    contactPerson: row.contactPerson,
    phone: row.phone,
    email: row.email,
    area: row.area,
    notes: row.notes,
  };
}

function normalizeAddressKey(address: string): string {
  return address.trim().replace(/\s+/g, " ").toLocaleLowerCase("bg");
}

/**
 * Build a dry-run / commit plan from parsed RamboBook sheets.
 * `existing` marks rows that already exist in the DB (skip create).
 */
export function buildImportPlan(
  firmsRows: RamboFirmRow[],
  sitesRows: RamboSiteRow[],
  existing?: ExistingImportIndex,
): ImportPlan {
  const stats = emptyStats();
  const reviews: ReviewDraft[] = [];
  const clients: PlannedClient[] = [];
  const sites: PlannedSite[] = [];

  /** EIK → client key for site matching (planned + existing). */
  const eikToClientKey = new Map<string, string>();
  const seenKeys = new Set<string>();

  const pushReview = (draft: ReviewDraft) => {
    reviews.push(draft);
    stats.reviewRows += 1;
    if (draft.resolution === ImportResolution.MANUAL_REQUIRED) {
      stats.manualReviewRows += 1;
    }
  };

  // Pass 1 — unique firms → clients
  for (const row of firmsRows) {
    const name = collapseClientDisplayName(row.firmName);
    const eik = normalizeImportEik(row.eikRaw);
    const { usable, validChecksum } = isUsableImportEik(eik);

    if (!usable) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.CLIENT,
        rawData: firmRawData(row),
        issue: ImportIssue.MISSING_EIK,
        resolution: ImportResolution.MANUAL_REQUIRED,
      });
      stats.clientsSkipped += 1;
      continue;
    }

    const key = clientDedupeKey(eik, name);

    if (seenKeys.has(key)) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.CLIENT,
        rawData: firmRawData(row),
        issue: ImportIssue.DUPLICATE_EIK_IN_FILE,
        resolution: ImportResolution.AUTO,
      });
      stats.clientsSkipped += 1;
      continue;
    }
    seenKeys.add(key);
    eikToClientKey.set(eik!, key);

    if (existing?.eiks.has(eik!)) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.CLIENT,
        rawData: firmRawData(row),
        issue: ImportIssue.EXISTING_CLIENT,
        resolution: ImportResolution.AUTO,
      });
      stats.clientsSkipped += 1;
      continue;
    }

    if (!validChecksum) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.CLIENT,
        rawData: firmRawData(row),
        issue: ImportIssue.INVALID_EIK,
        resolution: ImportResolution.AUTO,
      });
    }

    const phoneResult = resolveImportPhone(row.phones, null);
    if (phoneResult.extractedFromNotes) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.CLIENT,
        rawData: firmRawData(row),
        issue: ImportIssue.PHONE_EXTRACTED_FROM_NOTES,
        resolution: ImportResolution.AUTO,
      });
    }

    clients.push({
      key,
      eik,
      vatNumber: deriveVatFromRawEik(row.eikRaw),
      name,
      registeredAddress: row.firmAddress
        ? collapseClientDisplayName(row.firmAddress)
        : null,
      legalRepresentative: row.contactPersons
        ? collapseClientDisplayName(row.contactPersons)
        : null,
      phone: phoneResult.phone,
      email: sanitizeEmail(row.email),
      sourceRowNumber: row.rowNumber,
    });
    stats.clientsCreated += 1;
  }

  // Seed eik map from existing DB clients not present in the firms sheet.
  if (existing) {
    for (const eik of existing.eiks) {
      if (!eikToClientKey.has(eik)) {
        eikToClientKey.set(eik, clientDedupeKey(eik, eik));
      }
    }
  }

  // Pass 2 — sites
  for (const row of sitesRows) {
    const eik = normalizeImportEik(row.eikRaw);
    const clientKey = eik ? eikToClientKey.get(eik) : undefined;

    if (!eik || !clientKey) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.CLIENT_NOT_FOUND,
        resolution: ImportResolution.MANUAL_REQUIRED,
      });
      stats.sitesSkipped += 1;
      continue;
    }

    const addressRaw = row.siteAddress?.trim() || row.firmAddress?.trim() || "";
    if (!addressRaw) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.MISSING_ADDRESS,
        resolution: ImportResolution.MANUAL_REQUIRED,
      });
      stats.sitesSkipped += 1;
      continue;
    }
    const address = collapseClientDisplayName(addressRaw);

    const existingAddresses = existing?.siteAddressesByEik.get(eik);
    if (existingAddresses?.has(normalizeAddressKey(address))) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.EXISTING_SITE,
        resolution: ImportResolution.AUTO,
      });
      stats.sitesSkipped += 1;
      continue;
    }

    const areas = splitAreas(row.area);
    let areaName = areas.primary;
    if (!areaName) {
      areaName = UNKNOWN_AREA;
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.MISSING_AREA,
        resolution: ImportResolution.AUTO,
      });
    } else if (areas.extra.length > 0) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.MULTIPLE_AREAS,
        resolution: ImportResolution.AUTO,
      });
    }

    const sector = mapSectorToSiteType(row.sector);
    if (sector.unmapped) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.UNMAPPED_SECTOR,
        resolution: ImportResolution.AUTO,
      });
    }

    const phoneResult = resolveImportPhone(row.phone, row.notes);
    if (phoneResult.extractedFromNotes) {
      pushReview({
        rowNumber: row.rowNumber,
        entityType: ImportEntityType.SITE,
        rawData: siteRawData(row),
        issue: ImportIssue.PHONE_EXTRACTED_FROM_NOTES,
        resolution: ImportResolution.AUTO,
      });
    }

    const notes = joinNotes(row.notes, areas.note);

    sites.push({
      clientKey,
      clientEik: eik,
      name: collapseClientDisplayName(row.firmName),
      address,
      areaName,
      siteTypeName: sector.siteTypeName,
      contactPerson: row.contactPerson
        ? collapseClientDisplayName(row.contactPerson)
        : null,
      contactPhone: phoneResult.phone,
      notes,
      sourceRowNumber: row.rowNumber,
    });
    stats.sitesCreated += 1;
  }

  return { clients, sites, reviews, stats };
}
