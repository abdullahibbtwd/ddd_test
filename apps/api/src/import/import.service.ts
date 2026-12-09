import {
  ClientKind,
  ImportBatchStatus,
  ImportEntityType,
  ImportResolution,
  ImportStatsSchema,
  SiteStatus,
  cleanClientName,
  collapseClientDisplayName,
  collapseSiteDisplayName,
  createId,
  deriveVatFromRawEik,
  ErrorCode,
  isUsableImportEik,
  mapSectorToSiteType,
  normalizeAreaName,
  normalizeClientName,
  normalizeImportEik,
  resolveImportPhone,
  splitAreas,
  type ImportBatchSummary,
  type ImportReviewListResponse,
  type ImportReviewRow,
  type ImportStats,
  type ResolveImportReviewBody,
  type ResolveImportReviewResponse,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { AppException } from "../common/errors/app.exception";
import { Prisma } from "../generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import {
  buildImportPlan,
  type ExistingImportIndex,
  type ImportPlan,
  type PlannedClient,
  type PlannedSite,
} from "./rambo-plan";
import { parseRamboWorkbook } from "./rambo-workbook";

const UNKNOWN_AREA = "Неизвестен район";
const NOTES_MAX = 2000;

function rawString(
  raw: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = raw[key];
    if (value == null) continue;
    const trimmed = String(value).trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

function sanitizeEmail(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return z.string().email().safeParse(trimmed).success ? trimmed : null;
}

function truncateNotes(value: string | null): string | null {
  if (value == null) return null;
  if (value.length <= NOTES_MAX) return value;
  return value.slice(0, NOTES_MAX);
}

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

function normalizeAddressKey(address: string): string {
  return address.trim().replace(/\s+/g, " ").toLocaleLowerCase("bg");
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

@Injectable()
export class ImportService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private toSummary(batch: {
    id: string;
    filename: string;
    status: string;
    createdAt: Date;
    stats: unknown;
  }): ImportBatchSummary {
    return {
      id: batch.id,
      filename: batch.filename,
      status: batch.status as ImportBatchSummary["status"],
      createdAt: batch.createdAt.toISOString(),
      stats: ImportStatsSchema.parse(batch.stats),
    };
  }

  private async loadExistingIndex(): Promise<ExistingImportIndex> {
    const [clients, sites] = await Promise.all([
      this.prisma.client.findMany({
        where: { eik: { not: null } },
        select: { eik: true },
      }),
      this.prisma.site.findMany({
        select: {
          address: true,
          client: { select: { eik: true } },
        },
      }),
    ]);

    const eiks = new Set<string>();
    for (const row of clients) {
      if (row.eik) eiks.add(row.eik);
    }

    const siteAddressesByEik = new Map<string, Set<string>>();
    for (const row of sites) {
      const eik = row.client.eik;
      if (!eik) continue;
      let set = siteAddressesByEik.get(eik);
      if (!set) {
        set = new Set();
        siteAddressesByEik.set(eik, set);
      }
      set.add(normalizeAddressKey(row.address));
    }

    return { eiks, siteAddressesByEik };
  }

  async dryRun(fileBuffer: Buffer, filename: string): Promise<ImportBatchSummary> {
    let parsed;
    try {
      parsed = await parseRamboWorkbook(fileBuffer);
    } catch (error) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        error instanceof Error ? error.message : "Invalid workbook",
      );
    }

    const existing = await this.loadExistingIndex();
    const plan = buildImportPlan(parsed.firms, parsed.sites, existing);
    const batchId = createId();

    await this.prisma.transaction(async (tx) => {
      await tx.importBatch.create({
        data: {
          id: batchId,
          filename,
          status: ImportBatchStatus.DRY_RUN,
          stats: plan.stats,
          plan: plan as object,
        },
      });

      if (plan.reviews.length > 0) {
        await tx.importReviewRow.createMany({
          data: plan.reviews.map((review) => ({
            id: createId(),
            batchId,
            rowNumber: review.rowNumber,
            entityType: review.entityType,
            rawData: review.rawData,
            issue: review.issue,
            resolution: review.resolution,
          })),
        });
      }
    });

    const batch = await this.prisma.importBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    return this.toSummary(batch);
  }

  async getSummary(batchId: string): Promise<ImportBatchSummary> {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new AppException(ErrorCode.NOT_FOUND, "Import batch not found");
    }
    return this.toSummary(batch);
  }

  async getLatest(): Promise<ImportBatchSummary | null> {
    const batch = await this.prisma.importBatch.findFirst({
      orderBy: { createdAt: "desc" },
    });
    return batch ? this.toSummary(batch) : null;
  }

  async buildReviewCsv(batchId: string): Promise<string> {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
      select: { id: true },
    });
    if (!batch) {
      throw new AppException(ErrorCode.NOT_FOUND, "Import batch not found");
    }

    const rows = await this.prisma.importReviewRow.findMany({
      where: { batchId },
      orderBy: [{ rowNumber: "asc" }, { entityType: "asc" }],
    });

    const lines = ["row_number,entity_type,issue,resolution,raw_data"];
    for (const row of rows) {
      lines.push(
        [
          String(row.rowNumber),
          csvEscape(row.entityType),
          csvEscape(row.issue),
          csvEscape(row.resolution),
          csvEscape(JSON.stringify(row.rawData)),
        ].join(","),
      );
    }
    return `${lines.join("\n")}\n`;
  }

  async commit(batchId: string): Promise<ImportBatchSummary> {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new AppException(ErrorCode.NOT_FOUND, "Import batch not found");
    }
    if (batch.status !== ImportBatchStatus.DRY_RUN) {
      throw new AppException(
        ErrorCode.CONFLICT,
        `Import batch status is ${batch.status}; only DRY_RUN can be committed`,
      );
    }
    if (!batch.plan) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Import batch has no plan");
    }

    const plan = batch.plan as unknown as ImportPlan;
    const stats = emptyStats();
    stats.reviewRows = plan.stats.reviewRows;
    stats.manualReviewRows = plan.stats.manualReviewRows;

    await this.prisma.transaction(
      async (tx) => {
        const areaIdByNormalized = new Map<string, string>();
        const siteTypeIdByName = new Map<string, string>();
        const clientIdByKey = new Map<string, string>();
        const clientIdByEik = new Map<string, string>();

        const ensureArea = async (rawName: string): Promise<string> => {
          const name = normalizeAreaName(rawName);
          const normKey = name.toLocaleLowerCase("bg");
          const cached = areaIdByNormalized.get(normKey);
          if (cached) return cached;

          const existing = await tx.area.findFirst({
            where: { name: { equals: name, mode: "insensitive" } },
            select: { id: true, name: true },
          });
          if (existing) {
            areaIdByNormalized.set(normKey, existing.id);
            return existing.id;
          }

          const id = createId();
          await tx.area.create({
            data: { id, name, isActive: true },
          });
          areaIdByNormalized.set(normKey, id);
          return id;
        };

        const ensureSiteType = async (name: string): Promise<string> => {
          const cached = siteTypeIdByName.get(name);
          if (cached) return cached;

          const existing = await tx.siteType.findFirst({
            where: { name: { equals: name, mode: "insensitive" } },
            select: { id: true, name: true },
          });
          if (!existing) {
            throw new AppException(
              ErrorCode.VALIDATION_FAILED,
              `Site type "${name}" is not seeded`,
            );
          }
          siteTypeIdByName.set(name, existing.id);
          return existing.id;
        };

        // Resolve existing clients by EIK up front.
        const eiksNeeded = new Set<string>();
        for (const client of plan.clients) {
          if (client.eik) eiksNeeded.add(client.eik);
        }
        for (const site of plan.sites) {
          if (site.clientEik) eiksNeeded.add(site.clientEik);
        }

        if (eiksNeeded.size > 0) {
          const existingClients = await tx.client.findMany({
            where: { eik: { in: [...eiksNeeded] } },
            select: { id: true, eik: true },
          });
          for (const row of existingClients) {
            if (row.eik) clientIdByEik.set(row.eik, row.id);
          }
        }

        for (const client of plan.clients as PlannedClient[]) {
          if (client.eik && clientIdByEik.has(client.eik)) {
            const existingId = clientIdByEik.get(client.eik)!;
            clientIdByKey.set(client.key, existingId);
            stats.clientsSkipped += 1;
            continue;
          }

          const id = createId();
          const displayName = cleanClientName(client.name);
          await tx.client.create({
            data: {
              id,
              kind: ClientKind.COMPANY,
              name: displayName,
              nameNormalized: normalizeClientName(displayName),
              eik: client.eik,
              vatNumber: client.vatNumber,
              registeredAddress: client.registeredAddress,
              legalRepresentative: client.legalRepresentative,
              phone: client.phone,
              email: client.email,
              isActive: true,
              importBatchId: batchId,
            },
          });
          clientIdByKey.set(client.key, id);
          if (client.eik) clientIdByEik.set(client.eik, id);
          stats.clientsCreated += 1;
        }

        // Sites may reference existing clients not in plan.clients.
        for (const site of plan.sites as PlannedSite[]) {
          if (!clientIdByKey.has(site.clientKey) && site.clientEik) {
            const existingId = clientIdByEik.get(site.clientEik);
            if (existingId) {
              clientIdByKey.set(site.clientKey, existingId);
            }
          }
        }

        // Existing site addresses for skip detection at commit time.
        const existingSiteKeys = new Set<string>();
        const siteClientIds = [...new Set(clientIdByKey.values())];
        if (siteClientIds.length > 0) {
          const existingSites = await tx.site.findMany({
            where: { clientId: { in: siteClientIds } },
            select: { clientId: true, address: true },
          });
          for (const row of existingSites) {
            existingSiteKeys.add(
              `${row.clientId}|${normalizeAddressKey(row.address)}`,
            );
          }
        }

        for (const site of plan.sites as PlannedSite[]) {
          const clientId = clientIdByKey.get(site.clientKey);
          if (!clientId) {
            stats.sitesSkipped += 1;
            continue;
          }

          const address = collapseSiteDisplayName(site.address);
          const dedupeKey = `${clientId}|${normalizeAddressKey(address)}`;
          if (existingSiteKeys.has(dedupeKey)) {
            stats.sitesSkipped += 1;
            continue;
          }

          const areaId = await ensureArea(site.areaName);
          const siteTypeId = await ensureSiteType(site.siteTypeName);

          await tx.site.create({
            data: {
              id: createId(),
              clientId,
              areaId,
              siteTypeId,
              name: collapseSiteDisplayName(site.name),
              address,
              contactPerson: site.contactPerson,
              contactPhone: site.contactPhone,
              notes: site.notes,
              status: SiteStatus.ACTIVE,
              monitoringPointsCount: 0,
              importBatchId: batchId,
            },
          });
          existingSiteKeys.add(dedupeKey);
          stats.sitesCreated += 1;
        }

        await tx.importBatch.update({
          where: { id: batchId },
          data: {
            status: ImportBatchStatus.COMMITTED,
            stats,
          },
        });

        // Remove stale review rows from prior DRY_RUN batches so the review
        // queue only reflects the committed batch (N1).
        await tx.importReviewRow.deleteMany({
          where: {
            batchId: { not: batchId },
            batch: { status: ImportBatchStatus.DRY_RUN },
          },
        });
      },
      { timeout: 120_000 },
    );

    const updated = await this.prisma.importBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    return this.toSummary(updated);
  }

  private toReviewRow(row: {
    id: string;
    batchId: string;
    rowNumber: number;
    entityType: string;
    rawData: unknown;
    issue: string;
    resolution: string;
  }): ImportReviewRow {
    const rawData =
      row.rawData != null &&
      typeof row.rawData === "object" &&
      !Array.isArray(row.rawData)
        ? (row.rawData as Record<string, unknown>)
        : {};
    return {
      id: row.id,
      batchId: row.batchId,
      rowNumber: row.rowNumber,
      entityType: row.entityType as ImportReviewRow["entityType"],
      rawData,
      issue: row.issue,
      resolution: row.resolution as ImportReviewRow["resolution"],
    };
  }

  async listReview(): Promise<ImportReviewListResponse> {
    const hasCommitted =
      (await this.prisma.importBatch.count({
        where: { status: ImportBatchStatus.COMMITTED },
      })) > 0;
    const where: Prisma.ImportReviewRowWhereInput = {
      resolution: ImportResolution.MANUAL_REQUIRED,
      ...(hasCommitted
        ? { batch: { status: ImportBatchStatus.COMMITTED } }
        : { batch: { status: { not: ImportBatchStatus.ROLLED_BACK } } }),
    };
    const [total, rows] = await Promise.all([
      this.prisma.importReviewRow.count({ where }),
      this.prisma.importReviewRow.findMany({
        where,
        orderBy: { rowNumber: "asc" },
      }),
    ]);
    return {
      items: rows.map((row) => this.toReviewRow(row)),
      total,
    };
  }

  async resolveReview(
    id: string,
    body: ResolveImportReviewBody,
  ): Promise<ResolveImportReviewResponse> {
    const existing = await this.prisma.importReviewRow.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, "Import review row not found");
    }
    if (existing.resolution !== ImportResolution.MANUAL_REQUIRED) {
      throw new AppException(
        ErrorCode.CONFLICT,
        `Review row resolution is ${existing.resolution}; only MANUAL_REQUIRED can be resolved`,
      );
    }

    const raw = this.toReviewRow(existing).rawData;
    const entityType = existing.entityType as ImportReviewRow["entityType"];

    const result = await this.prisma.transaction(async (tx) => {
      let clientId: string | null = null;

      if (body.clientId) {
        const client = await tx.client.findUnique({
          where: { id: body.clientId },
          select: { id: true },
        });
        if (!client) {
          throw new AppException(ErrorCode.NOT_FOUND, "Client not found");
        }
        clientId = client.id;
      } else if (body.createClient) {
        const nameRaw = body.name ?? rawString(raw, "firmName");
        if (!nameRaw) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "Client name is required (provide name or firmName in raw data)",
          );
        }
        const eik = normalizeImportEik(body.eik ?? rawString(raw, "eikRaw"));
        const { usable } = isUsableImportEik(eik);
        if (!usable) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "Valid EIK is required to create a COMPANY client (provide eik)",
          );
        }

        const existingByEik = await tx.client.findFirst({
          where: { eik: eik! },
          select: { id: true },
        });
        if (existingByEik) {
          clientId = existingByEik.id;
        } else {
          const displayName = cleanClientName(nameRaw);
          const phoneResult = resolveImportPhone(
            rawString(raw, "phones", "phone"),
            rawString(raw, "notes"),
          );
          const newId = createId();
          await tx.client.create({
            data: {
              id: newId,
              kind: ClientKind.COMPANY,
              name: displayName,
              nameNormalized: normalizeClientName(displayName),
              eik,
              vatNumber: deriveVatFromRawEik(body.eik ?? rawString(raw, "eikRaw")),
              registeredAddress: rawString(raw, "firmAddress"),
              legalRepresentative: rawString(raw, "contactPerson", "contactPersons"),
              phone: phoneResult.phone,
              email: sanitizeEmail(rawString(raw, "email")),
              isActive: true,
              importBatchId: existing.batchId,
            },
          });
          clientId = newId;
        }
      } else if (entityType === ImportEntityType.SITE) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          "clientId or createClient required",
        );
      } else {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          "clientId or createClient required",
        );
      }

      let siteId: string | null = null;

      if (entityType === ImportEntityType.SITE) {
        if (!clientId) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "clientId or createClient required",
          );
        }

        const addressRaw =
          rawString(raw, "siteAddress") ?? rawString(raw, "firmAddress");
        if (!addressRaw) {
          throw new AppException(
            ErrorCode.VALIDATION_FAILED,
            "Site address is required (siteAddress or firmAddress)",
          );
        }
        const address = collapseSiteDisplayName(addressRaw);
        const addressKey = normalizeAddressKey(address);

        const clientSites = await tx.site.findMany({
          where: { clientId },
          select: { id: true, address: true },
        });
        const existingSite = clientSites.find(
          (s: { id: string; address: string }) =>
            normalizeAddressKey(s.address) === addressKey,
        );
        if (existingSite) {
          siteId = existingSite.id;
        } else {
          let areaId = body.areaId ?? null;
          if (areaId) {
            const area = await tx.area.findUnique({
              where: { id: areaId },
              select: { id: true },
            });
            if (!area) {
              throw new AppException(ErrorCode.NOT_FOUND, "Area not found");
            }
          } else {
            const areas = splitAreas(rawString(raw, "area", "areas"));
            const areaName = normalizeAreaName(areas.primary ?? UNKNOWN_AREA);
            const existingArea = await tx.area.findFirst({
              where: { name: { equals: areaName, mode: "insensitive" } },
              select: { id: true },
            });
            if (existingArea) {
              areaId = existingArea.id;
            } else {
              areaId = createId();
              await tx.area.create({
                data: { id: areaId, name: areaName, isActive: true },
              });
            }
          }

          let siteTypeId = body.siteTypeId ?? null;
          if (siteTypeId) {
            const siteType = await tx.siteType.findUnique({
              where: { id: siteTypeId },
              select: { id: true },
            });
            if (!siteType) {
              throw new AppException(ErrorCode.NOT_FOUND, "Site type not found");
            }
          } else {
            const sector = mapSectorToSiteType(rawString(raw, "sector", "sectors"));
            const siteType = await tx.siteType.findFirst({
              where: { name: { equals: sector.siteTypeName, mode: "insensitive" } },
              select: { id: true },
            });
            if (!siteType) {
              throw new AppException(
                ErrorCode.VALIDATION_FAILED,
                `Site type "${sector.siteTypeName}" is not seeded`,
              );
            }
            siteTypeId = siteType.id;
          }

          const phoneResult = resolveImportPhone(
            rawString(raw, "phone", "phones"),
            rawString(raw, "notes"),
          );
          const firmName = rawString(raw, "firmName");
          const siteName = collapseSiteDisplayName(firmName ?? address);
          const contactPerson = rawString(raw, "contactPerson", "contactPersons");
          const notes = truncateNotes(rawString(raw, "notes"));

          siteId = createId();
          await tx.site.create({
            data: {
              id: siteId,
              clientId,
              areaId: areaId!,
              siteTypeId: siteTypeId!,
              name: siteName,
              address,
              contactPerson: contactPerson
                ? collapseClientDisplayName(contactPerson)
                : null,
              contactPhone: phoneResult.phone,
              notes,
              status: SiteStatus.ACTIVE,
              monitoringPointsCount: 0,
              importBatchId: existing.batchId,
            },
          });
        }
      }

      const updated = await tx.importReviewRow.update({
        where: { id },
        data: { resolution: ImportResolution.RESOLVED },
      });

      return {
        review: this.toReviewRow(updated),
        clientId,
        siteId,
      };
    });

    return result;
  }

  async rollback(batchId: string): Promise<ImportBatchSummary> {
    const batch = await this.prisma.importBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new AppException(ErrorCode.NOT_FOUND, "Import batch not found");
    }
    if (batch.status === ImportBatchStatus.ROLLED_BACK) {
      throw new AppException(ErrorCode.CONFLICT, "Import batch already rolled back");
    }
    if (batch.status === ImportBatchStatus.DRY_RUN) {
      // No clients/sites to delete — just mark rolled back and clear plan.
      const updated = await this.prisma.importBatch.update({
        where: { id: batchId },
        data: {
          status: ImportBatchStatus.ROLLED_BACK,
          plan: Prisma.DbNull,
          stats: emptyStats(),
        },
      });
      return this.toSummary(updated);
    }

    await this.prisma.transaction(async (tx) => {
      await tx.site.deleteMany({ where: { importBatchId: batchId } });
      await tx.client.deleteMany({ where: { importBatchId: batchId } });
      await tx.importBatch.update({
        where: { id: batchId },
        data: {
          status: ImportBatchStatus.ROLLED_BACK,
          plan: Prisma.DbNull,
          stats: emptyStats(),
        },
      });
    });

    const updated = await this.prisma.importBatch.findUniqueOrThrow({
      where: { id: batchId },
    });
    return this.toSummary(updated);
  }
}
