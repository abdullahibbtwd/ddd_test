import {
  buildLineAmounts,
  createId,
  CURRENCY,
  defineAbilityFor,
  defaultDueDateFromIssued,
  DocumentType,
  ErrorCode,
  fieldMayIssueVisitInvoice,
  formatInvoiceNumber,
  firstDayOfMonth,
  InvoiceStatus,
  issueDataComplete,
  monthOf,
  Role,
  todayInSofia,
  VisitStatus,
  type IssueVisitInvoiceBody,
  type IssueVisitInvoiceResult,
} from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import { accessibleVisitWhere } from "../auth/accessible-where";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate, isoDateToDate } from "../common/date-string";
import {
  ClientMutationKind,
  clientMutationKey,
  findClientMutation,
  raceWinner,
  recordClientMutation,
} from "../common/client-mutation";
import { AppException } from "../common/errors/app.exception";
import type { Decimal } from "../generated/prisma/internal/prismaNamespace";
import { normalizeVatBasis } from "../invoices/invoice-line-vat-basis";
import { supplierSnapshotData } from "../invoices/supplier-snapshot";
import {
  lockInvoiceCounterForUpdate,
  lockInvoiceForUpdate,
  readInvoiceCounterValue,
} from "../prisma/lock-invoice";
import { assertCompanyProfileReady } from "../company-profile/company-profile.service";
import { PrismaService } from "../prisma/prisma.service";

const DEFAULT_VAT_RATE = "20.00";

const TREATMENT_LABELS: Record<string, string> = {
  INSECT_CONTROL: "Дезинсекция",
  RODENT_CONTROL: "Дератизация",
  DISINFECTION: "Дезинфекция",
  OTHER: "Друго",
};

function moneyString(value: Decimal | number | string, scale: 2 | 3 = 2): string {
  return Number(value).toFixed(scale);
}

/**
 * Visit-derived invoice issuance (Task 25).
 * FIELD: (created_by OR LEAD on visit_employees) + in-area.
 * ADMIN/OFFICE: any accessible visit.
 * Creates + issues in one transaction (no draft visible to FIELD).
 * Offline drafts (Task 34) replay here with `clientMutationId`; the real
 * number comes from the locked counter at sync time.
 */
@Injectable()
export class VisitInvoiceService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  async issueForVisit(
    user: AuthRequestUser,
    visitId: string,
    body: IssueVisitInvoiceBody = {},
  ): Promise<{ result: IssueVisitInvoiceResult; created: boolean }> {
    const ability = this.abilityFor(user);
    if (!ability.can("issueForOwnVisit", "Invoice") && !ability.can("manage", "all")) {
      throw new AppException(
        ErrorCode.FIELD_INVOICE_FORBIDDEN,
        "Нямате право да издавате фактура от посещение",
      );
    }

    const visit = await this.prisma.visit.findFirst({
      where: { AND: [{ id: visitId }, accessibleVisitWhere(ability)] },
      include: {
        site: {
          select: {
            id: true,
            name: true,
            clientId: true,
            areaId: true,
            excludeFromInvoicing: true,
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
          },
        },
        employees: { select: { userId: true, roleOnVisit: true } },
        invoiceLinks: { select: { invoiceId: true }, take: 1 },
      },
    });

    if (!visit) {
      // Out-of-area / missing → 404 (no existence leak). Match visit GET.
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }

    if (
      user.role === Role.FIELD &&
      !fieldMayIssueVisitInvoice({
        actorId: user.id,
        createdById: visit.createdById,
        employees: visit.employees,
      })
    ) {
      throw new AppException(
        ErrorCode.VISIT_NOT_OWNED,
        "Можете да издавате фактура само за посещения, които сте записали или водите като водещ",
      );
    }

    const key = clientMutationKey(user.id, ClientMutationKind.VISIT_INVOICE, visitId, body);
    const replayId = await findClientMutation(this.prisma, key);
    if (replayId) {
      return { result: await this.replayResult(replayId), created: false };
    }

    if (visit.site.excludeFromInvoicing) {
      throw new AppException(
        ErrorCode.SITE_EXCLUDED_FROM_INVOICING,
        "Обектът е маркиран без фактура",
        { siteId: visit.site.id, visitId },
      );
    }

    if (visit.status !== VisitStatus.ACTIVE) {
      throw new AppException(
        ErrorCode.VISIT_NOT_INVOICEABLE,
        "Анулирано посещение не може да бъде фактурирано",
      );
    }

    if (visit.invoiceLinks.length > 0) {
      throw new AppException(
        ErrorCode.VISIT_ALREADY_INVOICED,
        "Посещението вече е включено в друга фактура",
        {
          visitId,
          conflictingInvoiceId: visit.invoiceLinks[0]!.invoiceId,
        },
      );
    }

    const client = visit.site.client;
    if (!client) {
      throw new AppException(ErrorCode.NOT_FOUND, "Client not found for visit site");
    }

    const completeness = issueDataComplete({
      legalName: client.name,
      eik: client.eik,
      registeredAddress: client.registeredAddress,
      legalRepresentative: client.legalRepresentative,
    });
    if (!completeness.complete) {
      throw new AppException(
        ErrorCode.CLIENT_ISSUE_DATA_INCOMPLETE,
        "Липсват данни на клиента за издаване на фактура",
        { missing: completeness.missing },
      );
    }

    const description = `${visit.site.name} — ${
      TREATMENT_LABELS[visit.treatmentType] ?? visit.treatmentType
    }`;
    // Same computation as office visit-derived path (autoLineFromVisit):
    // chargedAmount as net unitPrice + 20% VAT. rateIncludesVat is stored on
    // the visit but the office path does not adjust for it today.
    const unitPrice = moneyString(visit.chargedAmount);
    const lineInput = {
      description,
      quantity: "1.000",
      unitPrice,
      vatRate: DEFAULT_VAT_RATE,
    };
    const amounts = buildLineAmounts(lineInput);
    const billingMonth = isoDateToDate(
      firstDayOfMonth(monthOf(todayInSofia(new Date()))),
    );
    const siteId = visit.site.id;
    const areaId = visit.site.areaId;
    const clientId = client.id;

    const existingMonth = await this.prisma.invoice.findFirst({
      where: {
        siteId,
        billingMonth,
        documentType: DocumentType.INVOICE,
        status: { not: InvoiceStatus.CANCELLED },
      },
      select: { id: true },
    });
    if (existingMonth) {
      const winnerId = await raceWinner(this.prisma, key);
      if (winnerId) return { result: await this.replayResult(winnerId), created: false };
      throw new AppException(
        ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH,
        "За този обект вече има фактура за избрания месец",
        {
          siteId,
          billingMonth: dateToIsoDate(billingMonth),
          conflictingInvoiceId: existingMonth.id,
        },
      );
    }

    const invoiceId = createId();

    try {
      const issued = await this.prisma.transaction(
        async (tx) => {
          await assertCompanyProfileReady(tx);

          await tx.invoice.create({
            data: {
              id: invoiceId,
              status: InvoiceStatus.DRAFT,
              documentType: DocumentType.INVOICE,
              clientId,
              currency: CURRENCY,
              netAmount: "0.00",
              vatAmount: "0.00",
              grossAmount: "0.00",
              notes: null,
              billingMonth,
              siteId,
              areaId,
              createdById: user.id,
            },
          });

          await tx.invoiceLine.create({
            data: {
              vatBasis: normalizeVatBasis(lineInput),
              id: createId(),
              invoiceId,
              lineNo: 1,
              description: lineInput.description,
              quantity: lineInput.quantity,
              unitPrice: lineInput.unitPrice,
              vatRate: lineInput.vatRate,
              lineTotal: amounts.lineTotal,
              vatAmount: amounts.vatAmount,
            },
          });

          await tx.invoiceVisit.create({
            data: {
              id: createId(),
              invoiceId,
              visitId: visit.id,
            },
          });

          const locked = await lockInvoiceForUpdate(tx, invoiceId);
          if (!locked || locked.status !== InvoiceStatus.DRAFT) {
            throw new AppException(
              ErrorCode.INVOICE_ALREADY_ISSUED,
              "Invoice is already issued",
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

          const issuedAt = new Date();
          const dueDate = isoDateToDate(
            defaultDueDateFromIssued(todayInSofia(issuedAt)),
          );
          const supplier = await supplierSnapshotData(tx);

          await tx.invoice.update({
            where: { id: invoiceId },
            data: {
              status: InvoiceStatus.ISSUED,
              number,
              issuedAt,
              issuedById: user.id,
              dueDate,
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

          await recordClientMutation(tx, key, invoiceId);
          return { number };
        },
        { timeout: 120_000, maxWait: 120_000 },
      );

      return {
        result: {
          invoiceId,
          number: issued.number,
          pdfUrl: `/api/invoices/${invoiceId}/pdf`,
        },
        created: true,
      };
    } catch (error) {
      const winnerId = await raceWinner(this.prisma, key);
      if (winnerId) return { result: await this.replayResult(winnerId), created: false };
      if (error instanceof AppException) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      if (/invoice_visit_visit_id|P2002/i.test(msg)) {
        throw new AppException(
          ErrorCode.VISIT_ALREADY_INVOICED,
          "Посещението вече е включено в друга фактура",
          { visitId },
        );
      }
      if (/invoices_site_billing_month/i.test(msg)) {
        throw new AppException(
          ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH,
          "За този обект вече има фактура за избрания месец",
          { siteId, billingMonth: dateToIsoDate(billingMonth) },
        );
      }
      throw error;
    }
  }

  private async replayResult(invoiceId: string): Promise<IssueVisitInvoiceResult> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      select: { number: true },
    });
    if (!invoice?.number) {
      throw new AppException(ErrorCode.INVOICE_NOT_FOUND, "Invoice not found");
    }
    return {
      invoiceId,
      number: invoice.number,
      pdfUrl: `/api/invoices/${invoiceId}/pdf`,
    };
  }

  /** Server-side flag for GET /visits/:id — do not derive in the UI. */
  canIssueInvoice(input: {
    user: AuthRequestUser;
    createdById: string;
    status: string;
    hasInvoice: boolean;
    excludeFromInvoicing: boolean;
    employees: Array<{ userId: string; roleOnVisit: string }>;
  }): boolean {
    if (input.excludeFromInvoicing) return false;
    if (input.hasInvoice) return false;
    if (input.status !== VisitStatus.ACTIVE) return false;
    const ability = this.abilityFor(input.user);
    if (!ability.can("issueForOwnVisit", "Invoice") && !ability.can("manage", "all")) {
      return false;
    }
    if (input.user.role === Role.FIELD) {
      return fieldMayIssueVisitInvoice({
        actorId: input.user.id,
        createdById: input.createdById,
        employees: input.employees,
      });
    }
    return true;
  }
}
