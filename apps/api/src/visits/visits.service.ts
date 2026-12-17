import {
  createId,
  defineAbilityFor,
  EmployeeRoleOnVisit,
  ErrorCode,
  PaymentRecordMethod,
  isFieldWindowErrorForDate,
  isFieldWindowErrorForEdit,
  Role,
  SiteStatus,
  todayInSofia,
  VisitStatus,
  type CancelVisitBody,
  type CreateVisitBody,
  type UpdateVisitBody,
  type VisitEmployeeInput,
  type VisitItem,
  type VisitListQuery,
  type VisitPage,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import {
  accessibleSiteWhere,
  accessibleVisitWhere,
} from "../auth/accessible-where";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate, isoDateToDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import type {
  EmployeeRoleOnVisit as PrismaEmployeeRole,
  Prisma,
  ServiceType as PrismaServiceType,
  VisitStatus as PrismaVisitStatus,
} from "../generated/prisma/client";
import type { Decimal } from "../generated/prisma/internal/prismaNamespace";
import { clearClientSignature, forgetSignatureObject } from "../products/client-signature";
import { PrismaService } from "../prisma/prisma.service";
import { StorageService } from "../storage/storage.service";
import { VisitInvoiceService } from "./visit-invoice.service";

type VisitEmployeeRow = {
  userId: string;
  roleOnVisit: PrismaEmployeeRole;
  user: { id: string; name: string };
};

type VisitRow = {
  id: string;
  siteId: string;
  visitDate: Date;
  treatmentType: PrismaServiceType;
  chargedAmount: Decimal;
  rateIncludesVat: boolean;
  subscriptionId: string | null;
  notes: string | null;
  status: PrismaVisitStatus;
  cancelledAt: Date | null;
  cancelledById: string | null;
  cancelReason: string | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  clientMutationId: string;
  amountCollected: Decimal | null;
  paymentMethod: string | null;
  clientSignedName: string | null;
  clientSignedAt: Date | null;
  payments?: Array<{ id: string }>;
  site: {
    id: string;
    name: string;
    clientId?: string;
    areaId?: string;
    excludeFromInvoicing?: boolean;
    client?: { name: string; email?: string | null } | null;
    area?: { name: string } | null;
  };
  employees: VisitEmployeeRow[];
  invoiceLinks?: Array<{
    invoiceId: string;
    invoice?: {
      id: string;
      number: string | null;
      issuedAt: Date | null;
    };
  }>;
};

function moneyEqual(a: Decimal | number | string, b: number): boolean {
  return Number(a).toFixed(2) === Number(b).toFixed(2);
}

function moneyOrNullEqual(a: Decimal | null | undefined, b: number | undefined): boolean {
  if (a == null) return b === undefined;
  if (b === undefined) return false;
  return moneyEqual(a, b);
}

function notesEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = a == null || a === "" ? null : a;
  const nb = b == null || b === "" ? null : b;
  return na === nb;
}

function employeeSetKey(employees: { userId: string; role: string }[]): string {
  return [...employees]
    .map((e) => `${e.userId}:${e.role}`)
    .sort()
    .join("|");
}

@Injectable()
export class VisitsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(VisitInvoiceService)
    private readonly visitInvoice: VisitInvoiceService,
    @Inject(StorageService) private readonly storage: StorageService,
  ) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  private include: Prisma.VisitInclude = {
    site: {
      select: {
        id: true,
        name: true,
        clientId: true,
        areaId: true,
        excludeFromInvoicing: true,
        client: { select: { name: true, email: true } },
        area: { select: { name: true } },
      },
    },
    employees: {
      include: { user: { select: { id: true, name: true } } },
      orderBy: [{ roleOnVisit: "asc" }, { userId: "asc" }],
    },
    invoiceLinks: {
      select: {
        invoiceId: true,
        invoice: { select: { id: true, number: true, issuedAt: true } },
      },
      take: 1,
    },
    payments: {
      select: { id: true },
      orderBy: { createdAt: "asc" },
      take: 1,
    },
  };

  private toItem(row: VisitRow, caps?: {
    canIssueInvoice?: boolean;
    canEmailServiceReport?: boolean;
    clientEmail?: string | null;
  }): VisitItem {
    const link = row.invoiceLinks?.[0];
    const invoice = link?.invoice
      ? {
          id: link.invoice.id,
          number: link.invoice.number,
          issuedAt: link.invoice.issuedAt?.toISOString() ?? null,
        }
      : null;
    return {
      id: row.id,
      siteId: row.siteId,
      site: {
        id: row.site.id,
        name: row.site.name,
        ...(row.site.clientId ? { clientId: row.site.clientId } : {}),
        ...(row.site.client ? { clientName: row.site.client.name } : {}),
        ...(row.site.areaId ? { areaId: row.site.areaId } : {}),
        ...(row.site.area ? { areaName: row.site.area.name } : {}),
      },
      visitDate: dateToIsoDate(row.visitDate),
      treatmentType: row.treatmentType,
      chargedAmount: Number(row.chargedAmount),
      rateIncludesVat: row.rateIncludesVat,
      subscriptionId: row.subscriptionId,
      notes: row.notes,
      status: row.status,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      cancelledBy: row.cancelledById,
      cancelReason: row.cancelReason,
      createdBy: row.createdById,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      clientMutationId: row.clientMutationId,
      employees: row.employees.map((e) => ({
        userId: e.userId,
        fullName: e.user.name,
        role: e.roleOnVisit,
      })),
      invoiceId: link?.invoiceId ?? null,
      invoice,
      ...(caps?.canIssueInvoice !== undefined
        ? { canIssueInvoice: caps.canIssueInvoice }
        : {}),
      ...(caps?.canEmailServiceReport !== undefined
        ? { canEmailServiceReport: caps.canEmailServiceReport }
        : {}),
      ...(caps?.clientEmail !== undefined ? { clientEmail: caps.clientEmail } : {}),
      amountCollected:
        row.amountCollected == null ? null : Number(row.amountCollected),
      paymentMethod:
        row.paymentMethod === PaymentRecordMethod.CASH ||
        row.paymentMethod === PaymentRecordMethod.BANK_TRANSFER ||
        row.paymentMethod === PaymentRecordMethod.CARD
          ? row.paymentMethod
          : null,
      paymentId: row.payments?.[0]?.id ?? null,
      clientSignature:
        row.clientSignedName && row.clientSignedAt
          ? {
              signedName: row.clientSignedName,
              signedAt: row.clientSignedAt.toISOString(),
            }
          : null,
    };
  }

  private canEmailServiceReport(
    user: AuthRequestUser,
    row: VisitRow,
  ): boolean {
    const ability = this.abilityFor(user);
    if (!ability.can("email", "ServiceReport") && !ability.can("manage", "all")) {
      return false;
    }
    if (!row.siteId || !row.visitDate || !row.treatmentType) return false;
    if (row.employees.length === 0) return false;
    if (user.role === Role.FIELD && row.createdById !== user.id) return false;
    return true;
  }

  private assertFieldDateWindow(user: AuthRequestUser, visitDate: string, now = new Date()) {
    if (user.role !== Role.FIELD) return;
    const today = todayInSofia(now);
    const code = isFieldWindowErrorForDate(visitDate, today);
    if (code) {
      throw new AppException(ErrorCode.VISIT_DATE_OUT_OF_WINDOW, "Visit date out of FIELD window");
    }
  }

  private assertFieldEditWindow(user: AuthRequestUser, createdAt: Date, now = new Date()) {
    if (user.role !== Role.FIELD) return;
    const code = isFieldWindowErrorForEdit(createdAt.toISOString(), now.toISOString());
    if (code) {
      throw new AppException(ErrorCode.VISIT_EDIT_WINDOW_EXPIRED, "FIELD edit window expired");
    }
  }

  private assertOwner(user: AuthRequestUser, createdById: string) {
    if (user.role !== Role.FIELD) return;
    if (createdById !== user.id) {
      throw new AppException(ErrorCode.VISIT_NOT_OWNER, "FIELD may only edit own visits");
    }
  }

  private assertNotFuture(visitDate: string, now = new Date()) {
    const today = todayInSofia(now);
    if (visitDate > today) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "visitDate cannot be in the future", [
        { path: "visitDate", message: "visitDate cannot be in the future" },
      ]);
    }
  }

  private resolveEmployees(
    user: AuthRequestUser,
    employees: VisitEmployeeInput[] | undefined,
  ): VisitEmployeeInput[] {
    if (!employees || employees.length === 0) {
      return [{ userId: user.id, role: EmployeeRoleOnVisit.LEAD }];
    }
    return employees;
  }

  private async assertActiveUsers(userIds: string[]): Promise<void> {
    const unique = [...new Set(userIds)];
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique }, isActive: true },
      select: { id: true },
    });
    if (rows.length !== unique.length) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "One or more employees are inactive", [
        { path: "employees", message: "All employees must be active users" },
      ]);
    }
  }

  private async loadCurrentSubscription(siteId: string, asOfDate: string) {
    const asOf = isoDateToDate(asOfDate);
    return this.prisma.subscription.findFirst({
      where: {
        siteId,
        startDate: { lte: asOf },
        OR: [{ endDate: null }, { endDate: { gte: asOf } }],
      },
      orderBy: { startDate: "desc" },
    });
  }

  private async assertSiteInScope(
    user: AuthRequestUser,
    siteId: string,
    opts: { forWrite: boolean },
  ): Promise<{ id: string; status: string; areaId: string; name: string }> {
    const ability = this.abilityFor(user);
    const scope = accessibleSiteWhere(ability);
    const site = await this.prisma.site.findFirst({
      where: { AND: [{ id: siteId }, scope] },
      select: { id: true, status: true, areaId: true, name: true },
    });
    if (!site) {
      if (opts.forWrite && user.role === Role.FIELD) {
        // Exists but out of scope → 403; missing → also hide as out of scope for FIELD writes.
        const exists = await this.prisma.site.findUnique({
          where: { id: siteId },
          select: { id: true },
        });
        if (exists) {
          throw new AppException(ErrorCode.FORBIDDEN, "Site out of scope for create");
        }
        throw new AppException(ErrorCode.SITE_OUT_OF_SCOPE, "Site out of scope");
      }
      throw new AppException(ErrorCode.SITE_OUT_OF_SCOPE, "Site out of scope");
    }
    return site;
  }

  private bodiesMatch(
    existing: VisitRow,
    body: CreateVisitBody,
    resolvedEmployees: VisitEmployeeInput[],
    chargedAmount: number,
    rateIncludesVat: boolean,
    subscriptionId: string | null,
  ): boolean {
    if (existing.siteId !== body.siteId) return false;
    if (dateToIsoDate(existing.visitDate) !== body.visitDate) return false;
    if (existing.treatmentType !== body.treatmentType) return false;
    if (!moneyEqual(existing.chargedAmount, chargedAmount)) return false;
    if (existing.rateIncludesVat !== rateIncludesVat) return false;
    if ((existing.subscriptionId ?? null) !== (subscriptionId ?? null)) return false;
    if (!notesEqual(existing.notes, body.notes ?? null)) return false;
    if (!moneyOrNullEqual(existing.amountCollected, body.amountCollected)) return false;
    if ((existing.paymentMethod ?? null) !== (body.paymentMethod ?? null)) return false;
    const existingSet = employeeSetKey(
      existing.employees.map((e) => ({ userId: e.userId, role: e.roleOnVisit })),
    );
    const incomingSet = employeeSetKey(resolvedEmployees);
    return existingSet === incomingSet;
  }

  async findPage(user: AuthRequestUser, query: VisitListQuery): Promise<VisitPage> {
    const ability = this.abilityFor(user);
    const scope = accessibleVisitWhere(ability);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    // D23: FIELD may list visits without a siteId — the area scope above still applies.

    const where: Prisma.VisitWhereInput = { AND: [scope] };
    if (query.siteId) {
      (where.AND as Prisma.VisitWhereInput[]).push({ siteId: query.siteId });
    }
    if (query.areaId) {
      (where.AND as Prisma.VisitWhereInput[]).push({ site: { areaId: query.areaId } });
    }
    if (query.employeeId) {
      (where.AND as Prisma.VisitWhereInput[]).push({
        employees: { some: { userId: query.employeeId } },
      });
    }
    if (query.from) {
      (where.AND as Prisma.VisitWhereInput[]).push({
        visitDate: { gte: isoDateToDate(query.from) },
      });
    }
    if (query.to) {
      (where.AND as Prisma.VisitWhereInput[]).push({
        visitDate: { lte: isoDateToDate(query.to) },
      });
    }
    if (query.treatmentType) {
      (where.AND as Prisma.VisitWhereInput[]).push({ treatmentType: query.treatmentType });
    }
    if (query.status) {
      (where.AND as Prisma.VisitWhereInput[]).push({ status: query.status });
    }

    const [total, rows] = await Promise.all([
      this.prisma.visit.count({ where }),
      this.prisma.visit.findMany({
        where,
        include: this.include,
        orderBy: [{ visitDate: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return {
      items: rows.map((row) => this.toItem(row as unknown as VisitRow)),
      total,
      page,
      pageSize,
    };
  }

  async findOne(user: AuthRequestUser, id: string): Promise<VisitItem> {
    const ability = this.abilityFor(user);
    const scope = accessibleVisitWhere(ability);
    const row = await this.prisma.visit.findFirst({
      where: { AND: [{ id }, scope] },
      include: this.include,
    });
    if (!row) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    const visitRow = row as unknown as VisitRow;
    const hasInvoice = (visitRow.invoiceLinks?.length ?? 0) > 0;
    return this.toItem(visitRow, {
      canIssueInvoice: this.visitInvoice.canIssueInvoice({
        user,
        createdById: visitRow.createdById,
        status: visitRow.status,
        hasInvoice,
        excludeFromInvoicing: visitRow.site.excludeFromInvoicing === true,
        employees: visitRow.employees.map((e) => ({
          userId: e.userId,
          roleOnVisit: e.roleOnVisit,
        })),
      }),
      canEmailServiceReport: this.canEmailServiceReport(user, visitRow),
      clientEmail: visitRow.site.client?.email ?? null,
    });
  }

  async create(
    user: AuthRequestUser,
    body: CreateVisitBody,
  ): Promise<{ item: VisitItem; created: boolean }> {
    this.assertNotFuture(body.visitDate);
    this.assertFieldDateWindow(user, body.visitDate);

    const site = await this.assertSiteInScope(user, body.siteId, { forWrite: true });
    if (site.status !== SiteStatus.ACTIVE) {
      throw new AppException(ErrorCode.SITE_TERMINATED, "Site is terminated");
    }

    const currentSub = await this.loadCurrentSubscription(body.siteId, body.visitDate);
    let chargedAmount: number;
    let rateIncludesVat: boolean;
    let subscriptionId: string | null = null;

    if (currentSub) {
      subscriptionId = currentSub.id;
      if (
        body.chargedAmount !== undefined &&
        (user.role === Role.OFFICE || user.role === Role.ADMIN)
      ) {
        chargedAmount = body.chargedAmount;
        rateIncludesVat =
          body.rateIncludesVat !== undefined
            ? body.rateIncludesVat
            : currentSub.rateIncludesVat;
      } else {
        // FIELD (and OFFICE/ADMIN without override) copy the subscription snapshot.
        chargedAmount = Number(currentSub.rate);
        rateIncludesVat = currentSub.rateIncludesVat;
      }
    } else {
      if (body.chargedAmount === undefined) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          "chargedAmount is required for one-off visits",
          [{ path: "chargedAmount", message: "chargedAmount is required when no subscription" }],
        );
      }
      chargedAmount = body.chargedAmount;
      rateIncludesVat = body.rateIncludesVat ?? false;
    }

    const resolvedEmployees = this.resolveEmployees(user, body.employees);
    await this.assertActiveUsers(resolvedEmployees.map((e) => e.userId));

    // Idempotent retry path: existing row with same (created_by, client_mutation_id).
    const existing = await this.prisma.visit.findUnique({
      where: {
        createdById_clientMutationId: {
          createdById: user.id,
          clientMutationId: body.clientMutationId,
        },
      },
      include: this.include,
    });
    if (existing) {
      if (
        this.bodiesMatch(
          existing as unknown as VisitRow,
          body,
          resolvedEmployees,
          chargedAmount,
          rateIncludesVat,
          subscriptionId,
        )
      ) {
        return { item: this.toItem(existing as unknown as VisitRow), created: false };
      }
      throw new AppException(
        ErrorCode.IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY,
        "Idempotency key reused with a different body",
      );
    }

    const visitId = createId();
    try {
      const row = await this.prisma.transaction(async (tx) => {
        await tx.visit.create({
          data: {
            id: visitId,
            siteId: body.siteId,
            visitDate: isoDateToDate(body.visitDate),
            treatmentType: body.treatmentType,
            chargedAmount,
            rateIncludesVat,
            subscriptionId,
            notes: body.notes ?? null,
            status: VisitStatus.ACTIVE,
            createdById: user.id,
            clientMutationId: body.clientMutationId,
            amountCollected:
              body.amountCollected !== undefined ? body.amountCollected.toFixed(2) : null,
            paymentMethod: body.paymentMethod ?? null,
          },
        });
        if (body.amountCollected !== undefined && body.paymentMethod) {
          const collectorId =
            resolvedEmployees.find((e) => e.role === EmployeeRoleOnVisit.LEAD)?.userId ??
            user.id;
          await tx.payment.create({
            data: {
              id: createId(),
              invoiceId: null,
              visitId,
              amount: body.amountCollected.toFixed(2),
              method: body.paymentMethod,
              paidAt: isoDateToDate(body.visitDate),
              collectedByUserId:
                body.paymentMethod === PaymentRecordMethod.CASH ? collectorId : null,
              notes: null,
              createdById: user.id,
            },
          });
        }
        await tx.visitEmployee.createMany({
          data: resolvedEmployees.map((e) => ({
            id: createId(),
            visitId,
            userId: e.userId,
            roleOnVisit: e.role,
          })),
        });
        return tx.visit.findUniqueOrThrow({
          where: { id: visitId },
          include: this.include,
        });
      });
      return { item: this.toItem(row as unknown as VisitRow), created: true };
    } catch (error) {
      if (this.isUniqueMutationViolation(error)) {
        const raced = await this.prisma.visit.findUnique({
          where: {
            createdById_clientMutationId: {
              createdById: user.id,
              clientMutationId: body.clientMutationId,
            },
          },
          include: this.include,
        });
        if (!raced) throw error;
        if (
          this.bodiesMatch(
            raced as unknown as VisitRow,
            body,
            resolvedEmployees,
            chargedAmount,
            rateIncludesVat,
            subscriptionId,
          )
        ) {
          return { item: this.toItem(raced as unknown as VisitRow), created: false };
        }
        throw new AppException(
          ErrorCode.IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY,
          "Idempotency key reused with a different body",
        );
      }
      if (this.isSubscriptionWindowViolation(error)) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          "visitDate is outside the linked subscription window",
          [
            {
              path: "visitDate",
              message: "visitDate must fall within the subscription period",
            },
          ],
        );
      }
      throw error;
    }
  }

  async update(
    user: AuthRequestUser,
    id: string,
    body: UpdateVisitBody,
  ): Promise<VisitItem> {
    const ability = this.abilityFor(user);
    const scope = accessibleVisitWhere(ability);
    const existing = await this.prisma.visit.findFirst({
      where: { AND: [{ id }, scope] },
      include: this.include,
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    if (existing.status === VisitStatus.CANCELLED) {
      throw new AppException(ErrorCode.VISIT_ALREADY_CANCELLED, "Visit already cancelled");
    }

    this.assertOwner(user, existing.createdById);
    this.assertFieldEditWindow(user, existing.createdAt);

    if (await this.isVisitInvoiced(id)) {
      throw new AppException(ErrorCode.FORBIDDEN, "Visit is invoiced and cannot be edited");
    }

    if (body.visitDate !== undefined) {
      this.assertNotFuture(body.visitDate);
      this.assertFieldDateWindow(user, body.visitDate);
    }

    if (
      user.role === Role.FIELD &&
      (body.chargedAmount !== undefined || body.rateIncludesVat !== undefined)
    ) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        "FIELD cannot change charged amount or VAT flag",
      );
    }

    if (body.employees) {
      await this.assertActiveUsers(body.employees.map((e) => e.userId));
    }

    const nextDate = body.visitDate ?? dateToIsoDate(existing.visitDate);
    const nextSubId =
      body.subscriptionId !== undefined ? body.subscriptionId : existing.subscriptionId;

    const canRecordCollection =
      body.amountCollected !== undefined &&
      body.paymentMethod !== undefined &&
      existing.amountCollected == null;

    const reportChanged =
      (body.visitDate !== undefined &&
        body.visitDate !== dateToIsoDate(existing.visitDate)) ||
      (body.treatmentType !== undefined && body.treatmentType !== existing.treatmentType) ||
      (body.employees !== undefined &&
        employeeSetKey(body.employees) !==
          employeeSetKey(
            existing.employees.map((e) => ({ userId: e.userId, role: e.roleOnVisit })),
          ));

    try {
      const written = await this.prisma.transaction(async (tx) => {
        await tx.visit.update({
          where: { id },
          data: {
            ...(body.visitDate !== undefined
              ? { visitDate: isoDateToDate(body.visitDate) }
              : {}),
            ...(body.treatmentType !== undefined
              ? { treatmentType: body.treatmentType }
              : {}),
            ...(body.chargedAmount !== undefined
              ? { chargedAmount: body.chargedAmount }
              : {}),
            ...(body.rateIncludesVat !== undefined
              ? { rateIncludesVat: body.rateIncludesVat }
              : {}),
            ...(body.subscriptionId !== undefined
              ? { subscriptionId: body.subscriptionId }
              : {}),
            ...(body.notes !== undefined ? { notes: body.notes } : {}),
            ...(canRecordCollection
              ? {
                  amountCollected: body.amountCollected!.toFixed(2),
                  paymentMethod: body.paymentMethod!,
                }
              : {}),
          },
        });

        if (canRecordCollection) {
          const leadSource = body.employees
            ? body.employees.find((e) => e.role === EmployeeRoleOnVisit.LEAD)?.userId
            : existing.employees.find((e) => e.roleOnVisit === EmployeeRoleOnVisit.LEAD)
                ?.userId;
          const collectorId = leadSource ?? user.id;
          await tx.payment.create({
            data: {
              id: createId(),
              invoiceId: null,
              visitId: id,
              amount: body.amountCollected!.toFixed(2),
              method: body.paymentMethod!,
              paidAt: isoDateToDate(nextDate),
              collectedByUserId:
                body.paymentMethod === PaymentRecordMethod.CASH ? collectorId : null,
              notes: null,
              createdById: user.id,
            },
          });
        }

        if (body.employees) {
          await tx.visitEmployee.deleteMany({ where: { visitId: id } });
          await tx.visitEmployee.createMany({
            data: body.employees.map((e) => ({
              id: createId(),
              visitId: id,
              userId: e.userId,
              roleOnVisit: e.role,
            })),
          });
        }

        // Re-validate subscription window after potential date/sub change.
        void nextDate;
        void nextSubId;

        const storageKey = reportChanged ? await clearClientSignature(tx, id) : null;
        const row = await tx.visit.findUniqueOrThrow({
          where: { id },
          include: this.include,
        });
        return { row, storageKey };
      });
      await forgetSignatureObject(this.storage, written.storageKey);
      return this.toItem(written.row as unknown as VisitRow);
    } catch (error) {
      if (this.isSubscriptionWindowViolation(error)) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          "visitDate is outside the linked subscription window",
          [
            {
              path: "visitDate",
              message: "visitDate must fall within the subscription period",
            },
          ],
        );
      }
      throw error;
    }
  }

  async cancel(
    user: AuthRequestUser,
    id: string,
    body: CancelVisitBody,
  ): Promise<VisitItem> {
    const ability = this.abilityFor(user);
    const scope = accessibleVisitWhere(ability);
    const existing = await this.prisma.visit.findFirst({
      where: { AND: [{ id }, scope] },
      include: this.include,
    });
    if (!existing) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    if (existing.status === VisitStatus.CANCELLED) {
      throw new AppException(ErrorCode.VISIT_ALREADY_CANCELLED, "Visit already cancelled");
    }

    this.assertOwner(user, existing.createdById);
    this.assertFieldEditWindow(user, existing.createdAt);

    if (await this.isVisitInvoiced(id)) {
      throw new AppException(ErrorCode.FORBIDDEN, "Visit is invoiced and cannot be cancelled");
    }

    const written = await this.prisma.transaction(async (tx) => {
      const storageKey = await clearClientSignature(tx, id);
      const row = await tx.visit.update({
        where: { id },
        data: {
          status: VisitStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledById: user.id,
          cancelReason: body.cancelReason.trim(),
        },
        include: this.include,
      });
      return { row, storageKey };
    });
    await forgetSignatureObject(this.storage, written.storageKey);
    return this.toItem(written.row as unknown as VisitRow);
  }

  isUniqueMutationViolation(error: unknown): boolean {
    const walk = (value: unknown, depth = 0): boolean => {
      if (depth > 6 || value == null || typeof value !== "object") return false;
      const obj = value as Record<string, unknown>;
      if (obj.code === "P2002") {
        const target = obj.meta && typeof obj.meta === "object"
          ? (obj.meta as { target?: string[] | string }).target
          : undefined;
        const text = Array.isArray(target) ? target.join(",") : String(target ?? "");
        if (/client_mutation|created_by/i.test(text) || text === "") return true;
      }
      if (
        typeof obj.message === "string" &&
        /visits_created_by_client_mutation_id|unique.*client_mutation/i.test(obj.message)
      ) {
        return true;
      }
      // Postgres unique_violation
      if (obj.code === "23505") return true;
      for (const key of ["cause", "meta", "original", "driverAdapterError", "error"]) {
        if (key in obj && walk(obj[key], depth + 1)) return true;
      }
      return false;
    };
    return walk(error);
  }

  isSubscriptionWindowViolation(error: unknown): boolean {
    const walk = (value: unknown, depth = 0): boolean => {
      if (depth > 6 || value == null || typeof value !== "object") return false;
      const obj = value as Record<string, unknown>;
      if (
        typeof obj.message === "string" &&
        /visits_subscription_window/i.test(obj.message)
      ) {
        return true;
      }
      for (const key of ["cause", "meta", "original", "driverAdapterError", "error"]) {
        if (key in obj && walk(obj[key], depth + 1)) return true;
      }
      return false;
    };
    return walk(error);
  }

  /** True when the visit is linked to any invoice (draft or issued). */
  private async isVisitInvoiced(visitId: string): Promise<boolean> {
    const link = await this.prisma.invoiceVisit.findFirst({
      where: { visitId },
      select: { id: true },
    });
    return link != null;
  }
}
