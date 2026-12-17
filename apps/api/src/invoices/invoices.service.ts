import {
  buildLineAmounts,
  addMoney,
  createId,
  CURRENCY,
  defineAbilityFor,
  defaultDueDateFromIssued,
  DocumentType,
  computeOutstandingV2,
  ErrorCode,
  formatInvoiceNumber,
  InvoiceStatus,
  Role,
  VisitStatus,
  firstDayOfMonth,
  issueDataComplete,
  monthOf,
  todayInSofia,
  type CancelInvoiceBody,
  type CreateInvoiceBody,
  type InvoiceItem,
  type InvoiceLineInput,
  type InvoiceListQuery,
  type InvoicePage,
  type UpdateInvoiceDraftBody,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate, isoDateToDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import type {
  DocumentType as PrismaDocumentType,
  InvoiceStatus as PrismaInvoiceStatus,
  Prisma,
  ServiceType as PrismaServiceType,
} from "../generated/prisma/client";
import type { Decimal } from "../generated/prisma/internal/prismaNamespace";
import {
  allowIssuedInvoiceMutation,
  lockInvoiceCounterForUpdate,
  lockInvoiceForUpdate,
  readInvoiceCounterValue,
} from "../prisma/lock-invoice";
import { PrismaService } from "../prisma/prisma.service";
import { assertCompanyProfileReady } from "../company-profile/company-profile.service";
import { supplierSnapshotData } from "./supplier-snapshot";
import { normalizeVatBasis } from "./invoice-line-vat-basis";
import { assertValidVatRates } from "./invoice-vat-rate";

const DEFAULT_VAT_RATE = "20.00";

const TREATMENT_LABELS: Record<PrismaServiceType, string> = {
  INSECT_CONTROL: "Дезинсекция",
  RODENT_CONTROL: "Дератизация",
  DISINFECTION: "Дезинфекция",
  OTHER: "Друго",
};

type InvoiceLineRow = {
  id: string;
  lineNo: number;
  description: string;
  quantity: Decimal;
  unitPrice: Decimal;
  vatRate: Decimal;
  lineTotal: Decimal;
  vatAmount: Decimal;
  vatBasis: string | null;
};

type InvoiceVisitRow = {
  visit: {
    id: string;
    visitDate: Date;
    treatmentType: PrismaServiceType;
    chargedAmount: Decimal;
    site: { name: string };
  };
};

type InvoiceRow = {
  id: string;
  number: string | null;
  status: PrismaInvoiceStatus;
  documentType: PrismaDocumentType;
  clientId: string;
  issuedAt: Date | null;
  issuedById: string | null;
  clientLegalName: string | null;
  clientEik: string | null;
  clientVatNumber: string | null;
  clientRegisteredAddress: string | null;
  clientLegalRepresentative: string | null;
  clientEmail: string | null;
  clientPhone: string | null;
  currency: string;
  netAmount: Decimal;
  vatAmount: Decimal;
  grossAmount: Decimal;
  notes: string | null;
  referencesInvoiceId: string | null;
  creditNoteReason: string | null;
  cancelReason: string | null;
  cancelledAt: Date | null;
  cancelledById: string | null;
  billingMonth: Date | null;
  siteId: string | null;
  areaId: string | null;
  emailSentAt: Date | null;
  emailLastError: string | null;
  dueDate: Date | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  client: {
    id: string;
    name: string;
    eik: string | null;
    vatNumber: string | null;
    registeredAddress: string | null;
    legalRepresentative: string | null;
    email: string | null;
    phone: string | null;
  };
  issuedBy: { id: string; name: string } | null;
  lines: InvoiceLineRow[];
  visits: InvoiceVisitRow[];
  referencedBy?: Array<{
    id: string;
    number: string | null;
    issuedAt: Date | null;
    documentType: PrismaDocumentType;
    grossAmount: Decimal;
    createdAt: Date;
  }>;
};

type VisitForLine = {
  id: string;
  treatmentType: PrismaServiceType;
  chargedAmount: Decimal;
  siteId: string;
  site: { name: string; areaId: string };
};

function moneyString(value: Decimal | number | string, scale: 2 | 3 = 2): string {
  return Number(value).toFixed(scale);
}

function endExclusiveUtc(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1));
}

@Injectable()
export class InvoicesService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  private assertCan(user: AuthRequestUser, action: "read" | "create" | "update") {
    const ability = this.abilityFor(user);
    if (!ability.can(action, "Invoice")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Forbidden");
    }
  }

  /**
   * Invoice ↔ payment ↔ visit relations make `Prisma.InvoiceInclude`
   * recursive past TypeScript's depth limit, so call sites pass this
   * with `as never` through {@link loadInvoice}.
   */
  private include: Prisma.InvoiceInclude = {
    client: {
      select: {
        id: true,
        name: true,
        eik: true,
        vatNumber: true,
        registeredAddress: true,
        legalRepresentative: true,
        email: true,
        phone: true,
      },
    },
    issuedBy: { select: { id: true, name: true } },
    lines: { orderBy: { lineNo: "asc" } },
    visits: {
      include: {
        visit: {
          select: {
            id: true,
            visitDate: true,
            treatmentType: true,
            chargedAmount: true,
            site: { select: { name: true } },
          },
        },
      },
    },
    referencedBy: {
      where: {
        documentType: { in: [DocumentType.CREDIT_NOTE, DocumentType.DEBIT_NOTE] },
      },
      select: {
        id: true,
        number: true,
        issuedAt: true,
        documentType: true,
        grossAmount: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    },
  };

  /** Loads the full invoice graph without expanding the recursive include type. */
  private findInvoice(
    db: Pick<PrismaService, "invoice"> | Prisma.TransactionClient,
    id: string,
  ): Promise<InvoiceRow | null> {
    const delegate = db.invoice as unknown as {
      findUnique: (args: { where: { id: string }; include: unknown }) => Promise<InvoiceRow | null>;
    };
    return delegate.findUnique({
      where: { id },
      include: this.include,
    });
  }

  private findInvoiceOrThrow(
    db: Pick<PrismaService, "invoice"> | Prisma.TransactionClient,
    id: string,
  ): Promise<InvoiceRow> {
    const delegate = db.invoice as unknown as {
      findUniqueOrThrow: (args: { where: { id: string }; include: unknown }) => Promise<InvoiceRow>;
    };
    return delegate.findUniqueOrThrow({
      where: { id },
      include: this.include,
    });
  }

  /**
   * Maps a loaded invoice row. `paymentsTotal` is the Σ payments for the row
   * (only used for INVOICE documents that have been issued).
   */
  private toItem(row: InvoiceRow, paymentsTotal = "0.00"): InvoiceItem {
    const hasSnapshot =
      row.status === InvoiceStatus.ISSUED ||
      row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE ||
      (row.status === InvoiceStatus.CANCELLED && row.number !== null);
    const credits = (row.referencedBy ?? []).filter(
      (r) => r.documentType === DocumentType.CREDIT_NOTE,
    );
    const debits = (row.referencedBy ?? []).filter(
      (r) => r.documentType === DocumentType.DEBIT_NOTE,
    );
    const noteView = (r: (typeof credits)[number]) => ({
      id: r.id,
      number: r.number,
      grossAmount: moneyString(r.grossAmount),
      createdAt: r.createdAt.toISOString(),
    });
    // Full-cancellation note: the credit whose gross equals the invoice gross.
    const creditNote =
      row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE
        ? (credits.find(
            (r) => moneyString(r.grossAmount) === moneyString(row.grossAmount),
          ) ?? credits[0])
        : undefined;
    let outstanding: string | undefined;
    if (
      hasSnapshot &&
      row.documentType === DocumentType.INVOICE &&
      row.status !== InvoiceStatus.CANCELLED
    ) {
      const creditsTotal = credits.reduce(
        (acc, r) => addMoney(acc, moneyString(r.grossAmount)),
        "0.00",
      );
      const debitsTotal = debits.reduce(
        (acc, r) => addMoney(acc, moneyString(r.grossAmount)),
        "0.00",
      );
      outstanding = computeOutstandingV2({
        gross: moneyString(row.grossAmount),
        paymentsTotal,
        creditNotesTotal: creditsTotal,
        debitNotesTotal: debitsTotal,
      });
    }
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      documentType: row.documentType,
      clientId: row.clientId,
      client: hasSnapshot
        ? null
        : {
            id: row.client.id,
            name: row.client.name,
            eik: row.client.eik,
            vatNumber: row.client.vatNumber,
            registeredAddress: row.client.registeredAddress,
            legalRepresentative: row.client.legalRepresentative,
            email: row.client.email,
            phone: row.client.phone,
          },
      snapshot: hasSnapshot
        ? {
            legalName: row.clientLegalName ?? "",
            eik: row.clientEik ?? "",
            vatNumber: row.clientVatNumber ?? "",
            registeredAddress: row.clientRegisteredAddress ?? "",
            legalRepresentative: row.clientLegalRepresentative ?? "",
            email: row.clientEmail,
            phone: row.clientPhone,
          }
        : null,
      currency: row.currency,
      netAmount: moneyString(row.netAmount),
      vatAmount: moneyString(row.vatAmount),
      grossAmount: moneyString(row.grossAmount),
      notes: row.notes,
      issuedAt: row.issuedAt?.toISOString() ?? null,
      issuedBy: row.issuedById,
      issuedByName: row.issuedBy?.name ?? null,
      createdBy: row.createdById,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      lines: row.lines.map((line) => ({
        id: line.id,
        lineNo: line.lineNo,
        description: line.description,
        quantity: moneyString(line.quantity, 3),
        unitPrice: moneyString(line.unitPrice),
        vatRate: moneyString(line.vatRate),
        lineTotal: moneyString(line.lineTotal),
        vatAmount: moneyString(line.vatAmount),
        vatBasis: line.vatBasis ?? null,
      })),
      visits: row.visits.map((link) => ({
        id: link.visit.id,
        visitDate: dateToIsoDate(link.visit.visitDate),
        siteName: link.visit.site.name,
        treatmentType: link.visit.treatmentType,
        chargedAmount: moneyString(link.visit.chargedAmount),
      })),
      referencesInvoiceId: row.referencesInvoiceId,
      creditNoteReason: row.creditNoteReason,
      cancelReason: row.cancelReason,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelledBy: row.cancelledById,
      billingMonth: row.billingMonth ? dateToIsoDate(row.billingMonth) : null,
      siteId: row.siteId,
      areaId: row.areaId,
      emailSentAt: row.emailSentAt?.toISOString() ?? null,
      emailLastError: row.emailLastError,
      dueDate: row.dueDate ? dateToIsoDate(row.dueDate) : null,
      creditNote:
        creditNote && creditNote.number && creditNote.issuedAt
          ? {
              id: creditNote.id,
              number: creditNote.number,
              issuedAt: creditNote.issuedAt.toISOString(),
            }
          : null,
      outstanding,
      creditNotes: hasSnapshot ? credits.map(noteView) : undefined,
      debitNotes: hasSnapshot ? debits.map(noteView) : undefined,
    };
  }

  /** Σ payments for one invoice (0.00 when none). */
  private async paymentsTotal(invoiceId: string): Promise<string> {
    const agg = await this.prisma.payment.aggregate({
      where: { invoiceId },
      _sum: { amount: true },
    });
    return moneyString(agg._sum.amount ?? 0);
  }

  /** toItem + payments aggregate (outstanding computed from the loaded notes). */
  private async toItemWithOutstanding(row: InvoiceRow): Promise<InvoiceItem> {
    const needsPayments =
      row.documentType === DocumentType.INVOICE &&
      (row.status === InvoiceStatus.ISSUED ||
        row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE);
    const paid = needsPayments ? await this.paymentsTotal(row.id) : "0.00";
    return this.toItem(row, paid);
  }

  private isSqlState(error: unknown, code: string): boolean {
    const walk = (value: unknown, depth = 0): boolean => {
      if (depth > 6 || value == null || typeof value !== "object") return false;
      const obj = value as Record<string, unknown>;
      if (obj.code === code) return true;
      if (typeof obj.message === "string" && obj.message.includes(code)) return true;
      for (const key of ["cause", "meta", "original", "driverAdapterError", "error"]) {
        if (key in obj && walk(obj[key], depth + 1)) return true;
      }
      return false;
    };
    return walk(error);
  }

  private isUniqueVisitViolation(error: unknown): boolean {
    const walk = (value: unknown, depth = 0): boolean => {
      if (depth > 6 || value == null || typeof value !== "object") return false;
      const obj = value as Record<string, unknown>;
      if (obj.code === "P2002") {
        const target = obj.meta && typeof obj.meta === "object"
          ? (obj.meta as { target?: string[] | string }).target
          : undefined;
        const targets = Array.isArray(target) ? target : target ? [target] : [];
        if (targets.some((t) => String(t).includes("visit"))) return true;
      }
      if (obj.code === "23505") {
        const msg = typeof obj.message === "string" ? obj.message : "";
        if (/invoice_visit_visit_id|visit_id/i.test(msg)) return true;
      }
      if (typeof obj.message === "string" && /invoice_visit_visit_id/i.test(obj.message)) {
        return true;
      }
      for (const key of ["cause", "meta", "original", "driverAdapterError", "error"]) {
        if (key in obj && walk(obj[key], depth + 1)) return true;
      }
      return false;
    };
    return walk(error);
  }

  private async throwVisitAlreadyInvoiced(visitId: string): Promise<never> {
    const link = await this.prisma.invoiceVisit.findFirst({
      where: { visitId },
      select: { invoiceId: true },
    });
    throw new AppException(
      ErrorCode.VISIT_ALREADY_INVOICED,
      "Visit is already linked to an invoice",
      { visitId, conflictingInvoiceId: link?.invoiceId ?? null },
    );
  }

  private isSiteBillingMonthViolation(error: unknown): boolean {
    const msg = error instanceof Error ? error.message : String(error);
    if (/invoices_site_billing_month/i.test(msg)) return true;
    return this.isSqlState(error, "23505") && !this.isUniqueVisitViolation(error);
  }

  private throwSiteAlreadyInvoiced(
    siteId: string,
    billingMonth: Date,
    conflictingInvoiceId: string | null,
  ): never {
    throw new AppException(
      ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH,
      "An invoice already exists for this site and billing month",
      {
        siteId,
        billingMonth: dateToIsoDate(billingMonth),
        conflictingInvoiceId,
      },
    );
  }

  private mapWriteError(error: unknown): never {
    if (this.isSqlState(error, "23P02")) {
      throw new AppException(ErrorCode.INVOICE_IMMUTABLE, "Issued invoice is immutable");
    }
    if (error instanceof AppException) throw error;
    // Non-zero rate with a vat_basis set, or a too-short basis string.
    const msg = error instanceof Error ? error.message : String(error);
    if (/invoice_lines_vat_basis_chk/i.test(msg)) {
      throw new AppException(
        ErrorCode.VAT_BASIS_REQUIRED,
        "Invalid VAT basis for line",
      );
    }
    throw error;
  }

  private autoLineFromVisit(visit: VisitForLine): InvoiceLineInput {
    return {
      description: `${visit.site.name} — ${TREATMENT_LABELS[visit.treatmentType] ?? visit.treatmentType}`,
      quantity: "1.000",
      unitPrice: moneyString(visit.chargedAmount),
      vatRate: DEFAULT_VAT_RATE,
    };
  }

  private lineCreateData(invoiceId: string, lines: InvoiceLineInput[]) {
    return lines.map((line, index) => {
      const amounts = buildLineAmounts(line);
      return {
        vatBasis: normalizeVatBasis(line),
        id: createId(),
        invoiceId,
        lineNo: index + 1,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        vatRate: line.vatRate,
        lineTotal: amounts.lineTotal,
        vatAmount: amounts.vatAmount,
      };
    });
  }

  /**
   * Validate visits are ACTIVE, belong to client (via site), and not already invoiced.
   */
  private async loadInvoiceableVisits(
    clientId: string,
    visitIds: string[],
    excludeInvoiceId?: string,
  ): Promise<VisitForLine[]> {
    if (visitIds.length === 0) return [];

    const uniqueIds = [...new Set(visitIds)];
    const visits = await this.prisma.visit.findMany({
      where: { id: { in: uniqueIds } },
      select: {
        id: true,
        status: true,
        treatmentType: true,
        chargedAmount: true,
        siteId: true,
        site: { select: { name: true, clientId: true, areaId: true, excludeFromInvoicing: true } },
        invoiceLinks: {
          select: { invoiceId: true },
          take: 1,
        },
      },
    });

    const byId = new Map(visits.map((v) => [v.id, v]));
    for (const visitId of uniqueIds) {
      const visit = byId.get(visitId);
      if (!visit || visit.status !== VisitStatus.ACTIVE || visit.site.clientId !== clientId) {
        throw new AppException(
          ErrorCode.VISIT_NOT_INVOICEABLE,
          "Visit cannot be invoiced",
          { visitId },
        );
      }
      const linkedInvoiceId = visit.invoiceLinks[0]?.invoiceId;
      const linkedToThisInvoice =
        excludeInvoiceId !== undefined && linkedInvoiceId === excludeInvoiceId;
      if (linkedInvoiceId && !linkedToThisInvoice) {
        throw new AppException(
          ErrorCode.VISIT_ALREADY_INVOICED,
          "Visit is already linked to an invoice",
          {
            visitId,
            conflictingInvoiceId: linkedInvoiceId,
          },
        );
      }
      if (visit.site.excludeFromInvoicing && !linkedToThisInvoice) {
        throw new AppException(
          ErrorCode.SITE_EXCLUDED_FROM_INVOICING,
          "Обектът е маркиран без фактура",
          { siteId: visit.siteId, visitId },
        );
      }
    }

    return uniqueIds.map((id) => {
      const v = byId.get(id)!;
      return {
        id: v.id,
        treatmentType: v.treatmentType,
        chargedAmount: v.chargedAmount,
        siteId: v.siteId,
        site: { name: v.site.name, areaId: v.site.areaId },
      };
    });
  }

  private resolveLines(
    lines: InvoiceLineInput[] | undefined,
    visits: VisitForLine[],
  ): InvoiceLineInput[] {
    if (lines && lines.length > 0) return lines;
    if (visits.length > 0 && (!lines || lines.length === 0)) {
      return visits.map((v) => this.autoLineFromVisit(v));
    }
    return lines ?? [];
  }

  async findPage(user: AuthRequestUser, query: InvoiceListQuery): Promise<InvoicePage> {
    this.assertCan(user, "read");

    const dateFilter =
      query.from || query.to
        ? {
            ...(query.from ? { gte: isoDateToDate(query.from) } : {}),
            ...(query.to ? { lt: endExclusiveUtc(query.to) } : {}),
          }
        : undefined;

    const where: Prisma.InvoiceWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { documentType: query.type } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(dateFilter
        ? {
            OR: [
              { status: InvoiceStatus.ISSUED, issuedAt: dateFilter },
              { status: InvoiceStatus.DRAFT, createdAt: dateFilter },
            ],
          }
        : {}),
    };

    const page = query.page;
    const pageSize = query.pageSize;
    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        include: {
          client: { select: { name: true } },
        },
        // DRAFT < ISSUED alphabetically; drafts use createdAt via null issuedAt + tertiary key.
        orderBy: [{ status: "asc" }, { issuedAt: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const parentIds = rows
      .filter((row) => row.documentType === DocumentType.INVOICE)
      .map((row) => row.id);
    const noteRows =
      parentIds.length > 0
        ? await this.prisma.invoice.findMany({
            where: {
              referencesInvoiceId: { in: parentIds },
              documentType: { in: [DocumentType.CREDIT_NOTE, DocumentType.DEBIT_NOTE] },
            },
            select: {
              id: true,
              number: true,
              documentType: true,
              grossAmount: true,
              createdAt: true,
              referencesInvoiceId: true,
            },
            orderBy: { createdAt: "asc" },
          })
        : [];
    const notesByParent = new Map<string, typeof noteRows>();
    for (const note of noteRows) {
      const key = note.referencesInvoiceId!;
      const list = notesByParent.get(key) ?? [];
      list.push(note);
      notesByParent.set(key, list);
    }

    const issuedIds = rows
      .filter(
        (row) =>
          row.documentType === DocumentType.INVOICE &&
          row.status !== InvoiceStatus.DRAFT,
      )
      .map((row) => row.id);
    const paymentGroups =
      issuedIds.length > 0
        ? await this.prisma.payment.groupBy({
            by: ["invoiceId"],
            where: { invoiceId: { in: issuedIds } },
            _sum: { amount: true },
          })
        : [];
    const paidByInvoice = new Map<string, string>();
    for (const group of paymentGroups) {
      if (!group.invoiceId) continue;
      paidByInvoice.set(group.invoiceId, moneyString(group._sum.amount ?? 0));
    }

    return {
      items: rows.map((row) => ({
        id: row.id,
        number: row.number,
        status: row.status,
        documentType: row.documentType,
        clientId: row.clientId,
        clientName:
          row.status === InvoiceStatus.ISSUED ||
          row.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE ||
          (row.status === InvoiceStatus.CANCELLED && row.number !== null)
            ? (row.clientLegalName ?? row.client.name)
            : row.client.name,
        currency: row.currency,
        grossAmount: moneyString(row.grossAmount),
        ...(row.documentType === DocumentType.INVOICE &&
        row.status !== InvoiceStatus.DRAFT &&
        row.status !== InvoiceStatus.CANCELLED
          ? {
              outstanding: computeOutstandingV2({
                gross: moneyString(row.grossAmount),
                paymentsTotal: paidByInvoice.get(row.id) ?? "0.00",
                creditNotesTotal: (notesByParent.get(row.id) ?? [])
                  .filter((note) => note.documentType === DocumentType.CREDIT_NOTE)
                  .reduce((acc, note) => addMoney(acc, moneyString(note.grossAmount)), "0.00"),
                debitNotesTotal: (notesByParent.get(row.id) ?? [])
                  .filter((note) => note.documentType === DocumentType.DEBIT_NOTE)
                  .reduce((acc, note) => addMoney(acc, moneyString(note.grossAmount)), "0.00"),
              }),
            }
          : {}),
        issuedAt: row.issuedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        relatedNotes:
          row.documentType === DocumentType.INVOICE
            ? (notesByParent.get(row.id) ?? []).map((note) => ({
                id: note.id,
                number: note.number,
                documentType: note.documentType,
                grossAmount: moneyString(note.grossAmount),
                createdAt: note.createdAt.toISOString(),
              }))
            : undefined,
      })),
      total,
      page,
      pageSize,
    };
  }

  async findOne(user: AuthRequestUser, id: string): Promise<InvoiceItem> {
    this.assertCan(user, "read");
    const row = await this.findInvoice(this.prisma, id);
    if (!row) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    return this.toItemWithOutstanding(row as unknown as InvoiceRow);
  }

  async create(user: AuthRequestUser, body: CreateInvoiceBody): Promise<InvoiceItem> {
    this.assertCan(user, "create");

    const client = await this.prisma.client.findUnique({ where: { id: body.clientId } });
    if (!client) {
      throw new AppException(ErrorCode.NOT_FOUND, "Client not found");
    }

    let siteId: string | null = null;
    let areaId: string | null = null;
    if (body.siteId) {
      const site = await this.prisma.site.findUnique({
        where: { id: body.siteId },
        select: { id: true, clientId: true, areaId: true, excludeFromInvoicing: true },
      });
      if (!site || site.clientId !== body.clientId) {
        throw new AppException(ErrorCode.NOT_FOUND, "Site not found for client");
      }
      if (site.excludeFromInvoicing) {
        throw new AppException(
          ErrorCode.SITE_EXCLUDED_FROM_INVOICING,
          "Обектът е маркиран без фактура",
          { siteId: site.id },
        );
      }
      siteId = site.id;
      areaId = site.areaId;
    } else if (body.visitIds && body.visitIds.length > 0) {
      // Derive site/area from the first visit when no explicit siteId.
      const firstVisit = await this.prisma.visit.findUnique({
        where: { id: body.visitIds[0] },
        select: { siteId: true, site: { select: { areaId: true } } },
      });
      if (firstVisit) {
        siteId = firstVisit.siteId;
        areaId = firstVisit.site.areaId;
      }
    }

    assertValidVatRates(body.lines);

    const visitIds = body.visitIds ?? [];
    const visits = await this.loadInvoiceableVisits(body.clientId, visitIds);
    const lines = this.resolveLines(body.lines, visits);

    const invoiceId = createId();
    // INVOICE rows require billing_month (invoices_billing_month_chk). The
    // unique index invoices_site_billing_month_uidx allows one INVOICE per
    // (site_id, billing_month); a second one is rejected with 409
    // SITE_ALREADY_INVOICED_FOR_MONTH (no silent site_id = NULL fallback).
    const billingMonth = isoDateToDate(
      firstDayOfMonth(monthOf(todayInSofia(new Date()))),
    );

    if (siteId) {
      const existing = await this.prisma.invoice.findFirst({
        where: {
          siteId,
          billingMonth,
          documentType: DocumentType.INVOICE,
          status: { not: InvoiceStatus.CANCELLED },
        },
        select: { id: true, number: true, status: true },
      });
      if (existing) this.throwSiteAlreadyInvoiced(siteId, billingMonth, existing.id);
    }

    try {
      const row = await this.prisma.transaction(async (tx) => {
        await tx.invoice.create({
          data: {
            id: invoiceId,
            status: InvoiceStatus.DRAFT,
            documentType: DocumentType.INVOICE,
            clientId: body.clientId,
            currency: CURRENCY,
            netAmount: "0.00",
            vatAmount: "0.00",
            grossAmount: "0.00",
            notes: body.notes ?? null,
            billingMonth,
            siteId,
            areaId,
            createdById: user.id,
          },
        });

        if (lines.length > 0) {
          await tx.invoiceLine.createMany({
            data: this.lineCreateData(invoiceId, lines),
          });
        }

        if (visits.length > 0) {
          await tx.invoiceVisit.createMany({
            data: visits.map((v) => ({
              id: createId(),
              invoiceId,
              visitId: v.id,
            })),
          });
        }

        return this.findInvoiceOrThrow(tx, invoiceId);
      });
      return this.toItemWithOutstanding(row as unknown as InvoiceRow);
    } catch (error) {
      if (this.isUniqueVisitViolation(error)) {
        const first = visitIds[0];
        if (first) await this.throwVisitAlreadyInvoiced(first);
      }
      // Race: another invoice took (site_id, billing_month) between check and insert.
      if (siteId && this.isSiteBillingMonthViolation(error)) {
        const winner = await this.prisma.invoice.findFirst({
          where: { siteId, billingMonth, documentType: DocumentType.INVOICE },
          select: { id: true },
        });
        this.throwSiteAlreadyInvoiced(siteId, billingMonth, winner?.id ?? null);
      }
      this.mapWriteError(error);
    }
  }

  async update(
    user: AuthRequestUser,
    id: string,
    body: UpdateInvoiceDraftBody,
  ): Promise<InvoiceItem> {
    this.assertCan(user, "update");

    const existing = await this.prisma.invoice.findUnique({
      where: { id },
      include: { visits: true },
    });
    if (!existing) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    const isIssued = existing.status === InvoiceStatus.ISSUED;
    if (!isIssued && existing.status !== InvoiceStatus.DRAFT) {
      throw new AppException(ErrorCode.INVOICE_ALREADY_ISSUED, "Invoice is already issued");
    }
    if (isIssued && user.role !== Role.ADMIN) {
      throw new AppException(ErrorCode.INVOICE_ALREADY_ISSUED, "Invoice is already issued");
    }

    assertValidVatRates(body.lines);

    const clientId = body.clientId ?? existing.clientId;
    if (body.clientId) {
      const client = await this.prisma.client.findUnique({ where: { id: body.clientId } });
      if (!client) {
        throw new AppException(ErrorCode.NOT_FOUND, "Client not found");
      }
    }

    const replaceVisits = body.visitIds !== undefined;
    const replaceLines = body.lines !== undefined;
    const nextVisitIds = replaceVisits
      ? body.visitIds!
      : existing.visits.map((v) => v.visitId);

    // Re-validate visits when client changes or visit set is replaced.
    const visitsForWrite =
      replaceVisits || body.clientId
        ? await this.loadInvoiceableVisits(clientId, nextVisitIds, id)
        : null;

    let linesToWrite: InvoiceLineInput[] | null = null;
    if (replaceLines && body.lines && body.lines.length > 0) {
      linesToWrite = body.lines;
    } else if (replaceVisits && (!body.lines || body.lines.length === 0)) {
      const visitRows =
        visitsForWrite ??
        (await this.loadInvoiceableVisits(clientId, nextVisitIds, id));
      linesToWrite = this.resolveLines(body.lines, visitRows);
    } else if (replaceLines) {
      // Explicit empty lines array clears lines without auto-generation.
      linesToWrite = body.lines ?? [];
    }

    if (isIssued && linesToWrite !== null && linesToWrite.length === 0) {
      throw new AppException(ErrorCode.EMPTY_INVOICE, "Invoice has no lines");
    }

    try {
      const derivedVisitSite =
        replaceVisits && !existing.siteId && visitsForWrite && visitsForWrite.length > 0
          ? visitsForWrite[0]!
          : null;

      const row = await this.prisma.transaction(async (tx) => {
        if (isIssued) {
          await allowIssuedInvoiceMutation(tx);
        }

        const locked = await lockInvoiceForUpdate(tx, id);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }
        if (isIssued && locked.status !== InvoiceStatus.ISSUED) {
          throw new AppException(ErrorCode.INVOICE_ALREADY_ISSUED, "Invoice is already issued");
        }
        if (!isIssued && locked.status !== InvoiceStatus.DRAFT) {
          throw new AppException(ErrorCode.INVOICE_ALREADY_ISSUED, "Invoice is already issued");
        }

        let clientSnapshot: {
          clientLegalName: string;
          clientEik: string;
          clientVatNumber: string;
          clientRegisteredAddress: string;
          clientLegalRepresentative: string;
          clientEmail: string | null;
          clientPhone: string | null;
        } | null = null;
        if (isIssued) {
          const client = await tx.client.findUniqueOrThrow({
            where: { id: clientId },
            select: {
              name: true,
              eik: true,
              vatNumber: true,
              registeredAddress: true,
              legalRepresentative: true,
              email: true,
              phone: true,
            },
          });
          clientSnapshot = {
            clientLegalName: client.name,
            clientEik: client.eik ?? "",
            clientVatNumber: client.vatNumber ?? "",
            clientRegisteredAddress: client.registeredAddress ?? "",
            clientLegalRepresentative: client.legalRepresentative ?? "",
            clientEmail: client.email,
            clientPhone: client.phone,
          };
        }

        await tx.invoice.update({
          where: { id },
          data: {
            ...(body.clientId ? { clientId: body.clientId } : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
            ...(derivedVisitSite
              ? {
                  siteId: derivedVisitSite.siteId,
                  areaId: derivedVisitSite.site.areaId,
                }
              : {}),
            ...(clientSnapshot ?? {}),
          },
        });

        if (replaceVisits) {
          await tx.invoiceVisit.deleteMany({ where: { invoiceId: id } });
          const visits = visitsForWrite ?? [];
          if (visits.length > 0) {
            await tx.invoiceVisit.createMany({
              data: visits.map((v) => ({
                id: createId(),
                invoiceId: id,
                visitId: v.id,
              })),
            });
          }
        }

        if (linesToWrite !== null) {
          await tx.invoiceLine.deleteMany({ where: { invoiceId: id } });
          if (linesToWrite.length > 0) {
            await tx.invoiceLine.createMany({
              data: this.lineCreateData(id, linesToWrite),
            });
          } else {
            await tx.invoice.update({
              where: { id },
              data: {
                netAmount: "0.00",
                vatAmount: "0.00",
                grossAmount: "0.00",
              },
            });
          }
        }

        return this.findInvoiceOrThrow(tx, id);
      });
      return this.toItemWithOutstanding(row as unknown as InvoiceRow);
    } catch (error) {
      if (this.isUniqueVisitViolation(error)) {
        const first = (body.visitIds ?? [])[0];
        if (first) await this.throwVisitAlreadyInvoiced(first);
        throw new AppException(
          ErrorCode.VISIT_ALREADY_INVOICED,
          "Visit is already linked to an invoice",
        );
      }
      this.mapWriteError(error);
    }
  }

  async issue(user: AuthRequestUser, id: string): Promise<InvoiceItem> {
    this.assertCan(user, "update");

    try {
      const row = await this.prisma.transaction(
        async (tx) => {
          const locked = await lockInvoiceForUpdate(tx, id);
          if (!locked) {
            throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
          }
          if (locked.status !== InvoiceStatus.DRAFT) {
            throw new AppException(
              ErrorCode.INVOICE_ALREADY_ISSUED,
              "Invoice is already issued",
            );
          }

          const issueLines: Array<{
            lineNo: number;
            vatRate: Decimal;
            vatBasis: string | null;
          }> = await tx.invoiceLine.findMany({
            where: { invoiceId: id },
            select: { lineNo: true, vatRate: true, vatBasis: true },
            orderBy: { lineNo: "asc" },
          });
          if (issueLines.length === 0) {
            throw new AppException(ErrorCode.EMPTY_INVOICE, "Invoice has no lines");
          }
          await assertCompanyProfileReady(tx);
          const missingBasis = issueLines.filter(
            (line) => Number(line.vatRate) === 0 && !line.vatBasis?.trim(),
          );
          if (missingBasis.length > 0) {
            throw new AppException(
              ErrorCode.VAT_BASIS_REQUIRED,
              "VAT basis is required for 0% VAT lines",
              { lineNos: missingBasis.map((line) => line.lineNo) },
            );
          }

          const counter = await lockInvoiceCounterForUpdate(tx);
          const used = Number(counter.next_value);
          const number = formatInvoiceNumber(used);

          await tx.invoiceCounter.update({
            where: { id: "default" },
            data: { nextValue: used + 1 },
          });

          const nextValue = Number(await readInvoiceCounterValue(tx));
          if (nextValue !== used + 1) {
            throw new AppException(
              ErrorCode.INVOICE_NUMBER_COUNTER_CORRUPTED,
              "Invoice number counter corrupted",
            );
          }

          const invoice = await tx.invoice.findUniqueOrThrow({
            where: { id },
            include: {
              client: {
                select: {
                  name: true,
                  eik: true,
                  vatNumber: true,
                  registeredAddress: true,
                  legalRepresentative: true,
                  email: true,
                  phone: true,
                },
              },
              visits: {
                take: 1,
                include: {
                  visit: {
                    select: {
                      siteId: true,
                      site: { select: { areaId: true } },
                    },
                  },
                },
              },
            },
          });

          const client = invoice.client;
          const completeness = issueDataComplete({
            legalName: client.name,
            eik: client.eik,
            registeredAddress: client.registeredAddress,
            legalRepresentative: client.legalRepresentative,
          });
          if (!completeness.complete) {
            throw new AppException(
              ErrorCode.CLIENT_ISSUE_DATA_INCOMPLETE,
              "Client issue data incomplete",
              { missing: completeness.missing },
            );
          }

          const issuedAt = new Date();
          const dueDate = isoDateToDate(
            defaultDueDateFromIssued(todayInSofia(issuedAt)),
          );
          const supplier = await supplierSnapshotData(tx);

          // Populate site_id + area_id from linked visit if still null (N4 / D29).
          let siteId = invoice.siteId;
          let areaId = invoice.areaId;
          if (!siteId && invoice.visits.length > 0) {
            const firstVisit = invoice.visits[0]!.visit;
            siteId = firstVisit.siteId;
            areaId = areaId ?? firstVisit.site.areaId;
          }
          if (siteId && !areaId) {
            const site = await tx.site.findUnique({
              where: { id: siteId },
              select: { areaId: true },
            });
            areaId = site?.areaId ?? null;
          }

          await tx.invoice.update({
            where: { id },
            data: {
              status: InvoiceStatus.ISSUED,
              number,
              issuedAt,
              issuedById: user.id,
              dueDate,
              siteId,
              areaId,
              clientLegalName: client.name,
              clientEik: client.eik ?? "",
              clientVatNumber: client.vatNumber ?? "",
              clientRegisteredAddress: client.registeredAddress ?? "",
              clientLegalRepresentative: client.legalRepresentative ?? "",
              clientEmail: client.email,
              clientPhone: client.phone,
              ...supplier,
            },
          });

          return this.findInvoiceOrThrow(tx, id);
        },
        // 50 parallel issuers serialize on the counter row; need a long maxWait
        // so pool acquisition does not time out while earlier txs hold the lock.
        { timeout: 120_000, maxWait: 120_000 },
      );
      return this.toItemWithOutstanding(row as unknown as InvoiceRow);
    } catch (error) {
      this.mapWriteError(error);
    }
  }

  /**
   * Direct invoice cancellation: requires a reason, keeps the original number,
   * and never deletes the row. Drafts: ADMIN/OFFICE. Issued: ADMIN only.
   */
  async cancel(
    user: AuthRequestUser,
    id: string,
    body: CancelInvoiceBody,
  ): Promise<InvoiceItem> {
    this.assertCan(user, "update");

    const reason = body.reason.trim();
    if (reason.length < 3) {
      throw new AppException(
        ErrorCode.VALIDATION_FAILED,
        "Cancellation reason must be at least 3 characters",
        [{ path: "reason", message: "Cancellation reason must be at least 3 characters" }],
      );
    }

    try {
      const row = await this.prisma.transaction(async (tx) => {
        const locked = await lockInvoiceForUpdate(tx, id);
        if (!locked) {
          throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
        }
        if (
          locked.status === InvoiceStatus.CANCELLED ||
          locked.status === InvoiceStatus.CANCELLED_BY_CREDIT_NOTE
        ) {
          throw new AppException(
            ErrorCode.CONFLICT,
            "Invoice is already cancelled",
          );
        }
        if (locked.status === InvoiceStatus.ISSUED && user.role !== Role.ADMIN) {
          throw new AppException(
            ErrorCode.FORBIDDEN,
            "Only an administrator can cancel an issued invoice",
          );
        }

        await tx.invoice.update({
          where: { id },
          data: {
            status: InvoiceStatus.CANCELLED,
            cancelReason: reason,
            cancelledAt: new Date(),
            cancelledById: user.id,
          },
        });

        return this.findInvoiceOrThrow(tx, id);
      });
      return this.toItemWithOutstanding(row as unknown as InvoiceRow);
    } catch (error) {
      this.mapWriteError(error);
    }
  }
}
