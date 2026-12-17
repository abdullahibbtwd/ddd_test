import {
  createId,
  defineAbilityFor,
  EmailEventKind,
  ErrorCode,
  jobId,
  QUEUE_NAMES,
  Role,
  type ServiceReportEmailBody,
  type ServiceReportEmailResult,
  type VisitProductSnapshotEntry,
} from "@ddcrm/shared";
import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable } from "@nestjs/common";
import type { Queue } from "bullmq";
import { accessibleVisitWhere } from "../auth/accessible-where";
import type { AuthRequestUser } from "../auth/auth.types";
import { dateToIsoDate } from "../common/date-string";
import { AppException } from "../common/errors/app.exception";
import { loadCompanyProfileOrThrow } from "../company-profile/company-profile.service";
import type { Prisma } from "../generated/prisma/client";
import { PdfService } from "../pdf/pdf.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  buildProtocolHtml,
  formatProtocolArea,
  formatProtocolDate,
  type ProtocolProductLine,
} from "./protocol-form";

export const SERVICE_REPORT_EMAIL_JOB = "send-service-report-email";

export type ServiceReportEmailJobData = {
  visitId: string;
  emailEventId: string;
  to: string;
  attempt: number;
};

/** ASCII-only slug for Content-Disposition (Node rejects non-ASCII header bytes). */
function slugify(value: string): string {
  const ascii = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return ascii || "report";
}

const visitReportInclude = {
  site: {
    include: {
      client: {
        select: {
          name: true,
          email: true,
          eik: true,
          registeredAddress: true,
          phone: true,
        },
      },
    },
  },
  employees: {
    include: { user: { select: { name: true } } },
    orderBy: [{ roleOnVisit: "asc" as const }, { userId: "asc" as const }],
  },
  visitProducts: {
    include: { product: true },
    orderBy: { createdAt: "asc" as const },
  },
} satisfies Prisma.VisitInclude;

@Injectable()
export class ServiceReportService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PdfService) private readonly pdf: PdfService,
    @InjectQueue(QUEUE_NAMES.SERVICE_REPORT_EMAIL)
    private readonly serviceReportEmailQueue: Queue<ServiceReportEmailJobData>,
  ) {}

  private abilityFor(user: AuthRequestUser) {
    return defineAbilityFor({
      id: user.id,
      role: user.role,
      areaIds: user.areaIds,
    });
  }

  private assertReady(visit: {
    siteId: string | null;
    site: unknown;
    visitDate: Date | null;
    treatmentType: string | null;
    employees: unknown[];
  }, code: typeof ErrorCode.REPORT_INSUFFICIENT_DATA | typeof ErrorCode.SERVICE_REPORT_NOT_READY) {
    const missing: string[] = [];
    if (!visit.siteId || !visit.site) missing.push("обект (site)");
    if (!visit.visitDate) missing.push("дата на посещение (visit_date)");
    if (!visit.treatmentType) missing.push("вид обработка (treatment_type)");
    if (visit.employees.length === 0) missing.push("поне един служител");
    if (missing.length > 0) {
      throw new AppException(
        code,
        `Недостатъчни данни за доклад: необходими са ${missing.join(", ")}`,
        { required: ["site", "visit_date", "treatment_type", "at_least_one_employee"], missing },
      );
    }
  }

  async render(
    user: AuthRequestUser,
    visitId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const ability = this.abilityFor(user);
    if (!ability.can("read", "Visit") && !ability.can("manage", "all")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Cannot read service report");
    }

    const visit = await this.prisma.visit.findFirst({
      where: { AND: [{ id: visitId }, accessibleVisitWhere(ability)] },
      include: visitReportInclude,
    });

    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }

    this.assertReady(visit, ErrorCode.REPORT_INSUFFICIENT_DATA);
    return this.renderLoaded(visit as never);
  }

  /** Worker path — no actor ability check; visit must already exist. */
  async renderByVisitId(visitId: string): Promise<{ buffer: Buffer; filename: string }> {
    const visit = await this.prisma.visit.findUnique({
      where: { id: visitId },
      include: visitReportInclude,
    });
    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }
    this.assertReady(visit, ErrorCode.SERVICE_REPORT_NOT_READY);
    return this.renderLoaded(visit as never);
  }

  private async renderLoaded(visit: {
    visitDate: Date;
    treatmentType: string;
    subscriptionId: string | null;
    visitProductsSnapshot: unknown;
    site: {
      name: string;
      address: string;
      floorAreaM2: { toString(): string } | null;
      client: {
        name: string;
        eik: string | null;
        registeredAddress: string | null;
        phone: string | null;
      };
    };
    employees: Array<{
      roleOnVisit: string;
      user: { name: string };
    }>;
    visitProducts: Array<{
      productId: string;
      quantity: { toString(): string };
      unit: string;
      notes: string | null;
      product: {
        name: string;
        serviceType: string | null;
        activeSubstances: string[];
        formulation: string;
        permitNumber: string | null;
        antidote: string | null;
        ventilationPeriod: string | null;
        exposurePeriod: string | null;
        recommendations: string | null;
      };
    }>;
  }): Promise<{ buffer: Buffer; filename: string }> {
    const snapshot = visit.visitProductsSnapshot as VisitProductSnapshotEntry[] | null;
    const products: ProtocolProductLine[] =
      snapshot != null
        ? snapshot.map((entry) => ({
            serviceType: entry.serviceType ?? null,
            name: entry.name,
            activeSubstances: entry.activeSubstances,
            formulation: entry.formulation,
            permitNumber: entry.permitNumber,
            antidote: entry.antidote,
            ventilationPeriod: entry.ventilationPeriod,
            exposurePeriod: entry.exposurePeriod,
            recommendations: entry.recommendations,
            quantity: entry.quantity,
            unit: entry.unit,
          }))
        : visit.visitProducts.map((vp) => ({
            serviceType: vp.product.serviceType,
            name: vp.product.name,
            activeSubstances: vp.product.activeSubstances,
            formulation: vp.product.formulation,
            permitNumber: vp.product.permitNumber,
            antidote: vp.product.antidote,
            ventilationPeriod: vp.product.ventilationPeriod,
            exposurePeriod: vp.product.exposurePeriod,
            recommendations: vp.product.recommendations,
            quantity: vp.quantity.toString(),
            unit: vp.unit,
          }));

    try {
      const profile = await loadCompanyProfileOrThrow(this.prisma);
      const visitDate = dateToIsoDate(visit.visitDate);
      const lead = visit.employees.find((employee) => employee.roleOnVisit === "LEAD");
      const performers = [
        ...(lead ? [lead.user.name] : []),
        ...visit.employees
          .filter((employee) => employee.roleOnVisit !== "LEAD")
          .map((employee) => employee.user.name),
      ];
      const html = this.pdf.renderTemplate(
        buildProtocolHtml({
          companyName: profile.legalName,
          companyAddress: profile.registeredAddress,
          companyEik: profile.eik,
          companyPhone: profile.phone,
          companyEmail: profile.email,
          clientName: visit.site.client.name,
          clientEik: visit.site.client.eik,
          clientAddress: visit.site.client.registeredAddress,
          clientPhone: visit.site.client.phone,
          siteName: visit.site.name,
          siteAddress: visit.site.address,
          siteArea: formatProtocolArea(visit.site.floorAreaM2?.toString() ?? null),
          longTermContract: visit.subscriptionId != null,
          visitTreatmentType: visit.treatmentType,
          visitDateLabel: formatProtocolDate(visitDate),
          preparedBy: lead?.user.name ?? performers[0] ?? "",
          performedBy: performers.join(", "),
          products,
        }),
      );
      const buffer = await this.pdf.fromHtml(html, {
        footer: false,
        margins: { top: "0.28", right: "0.28", bottom: "0.28", left: "0.28" },
      });
      const filename = `service-report-${slugify(visit.site.name)}-${visitDate}.pdf`;
      return { buffer, filename };
    } catch (error) {
      if (error instanceof AppException) throw error;
      throw new AppException(ErrorCode.REPORT_RENDER_FAILED, "Service report PDF render failed", {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async enqueueEmail(
    user: AuthRequestUser,
    visitId: string,
    body: ServiceReportEmailBody = {},
  ): Promise<ServiceReportEmailResult> {
    const ability = this.abilityFor(user);
    if (!ability.can("email", "ServiceReport") && !ability.can("manage", "all")) {
      throw new AppException(ErrorCode.FORBIDDEN, "Cannot email service report");
    }

    const visit = await this.prisma.visit.findFirst({
      where: { AND: [{ id: visitId }, accessibleVisitWhere(ability)] },
      include: {
        site: { include: { client: { select: { email: true, name: true } } } },
        employees: { select: { userId: true } },
      },
    });

    if (!visit) {
      throw new AppException(ErrorCode.NOT_FOUND, "Visit not found");
    }

    if (user.role === Role.FIELD && visit.createdById !== user.id) {
      throw new AppException(
        ErrorCode.VISIT_NOT_OWNED,
        "Можете да изпращате доклад само за собствените си посещения",
      );
    }

    this.assertReady(visit, ErrorCode.SERVICE_REPORT_NOT_READY);

    const override = body.to?.trim() || "";
    const clientEmail = visit.site.client?.email?.trim() || "";
    const to = override || clientEmail;
    if (!to) {
      throw new AppException(
        ErrorCode.NO_RECIPIENT_EMAIL,
        "Няма имейл адрес на клиента и не е посочен получател",
      );
    }
    const overrideUsed = Boolean(override);

    const attempt = 1;
    const deterministicJobId = jobId("service_report_email", visitId, attempt);
    const emailEventId = createId();

    try {
      await this.prisma.emailEvent.create({
        data: {
          id: emailEventId,
          visitId,
          kind: EmailEventKind.SERVICE_REPORT,
          toAddress: to,
          jobId: deterministicJobId,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/email_events_job_id|unique|P2002/i.test(msg)) {
        const existing = await this.prisma.emailEvent.findUnique({
          where: { jobId: deterministicJobId },
        });
        if (existing) {
          return {
            jobId: deterministicJobId,
            ...(overrideUsed ? { overrideUsed: true } : {}),
          };
        }
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to record email event", {
        cause: msg,
      });
    }

    try {
      await this.serviceReportEmailQueue.add(
        SERVICE_REPORT_EMAIL_JOB,
        { visitId, emailEventId, to, attempt },
        { jobId: deterministicJobId },
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/already exists|JobId|duplicat/i.test(msg)) {
        return {
          jobId: deterministicJobId,
          ...(overrideUsed ? { overrideUsed: true } : {}),
        };
      }
      throw new AppException(ErrorCode.EMAIL_ENQUEUE_FAILED, "Failed to enqueue email job");
    }

    return {
      jobId: deterministicJobId,
      ...(overrideUsed ? { overrideUsed: true } : {}),
    };
  }
}
