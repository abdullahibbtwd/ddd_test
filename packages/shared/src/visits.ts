import { z } from "zod";
import { EmployeeRoleOnVisitSchema } from "./employee-role-on-visit";
import { PageQuerySchema } from "./page-query";
import { PaymentRecordMethodSchema } from "./payments";
import { ServiceTypeSchema } from "./service-type";
import { VisitStatusSchema } from "./visit-status";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional();

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date (YYYY-MM-DD)");

export const VisitEmployeeInputSchema = z.object({
  userId: z.uuid(),
  role: EmployeeRoleOnVisitSchema,
});

export type VisitEmployeeInput = z.infer<typeof VisitEmployeeInputSchema>;

export const VisitEmployeeSchema = z.object({
  userId: z.uuid(),
  fullName: z.string(),
  role: EmployeeRoleOnVisitSchema,
});

export type VisitEmployee = z.infer<typeof VisitEmployeeSchema>;

export const VisitSiteSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** List enrichment (D23) — optional, present on API responses. */
  clientId: z.uuid().optional(),
  clientName: z.string().optional(),
  areaId: z.uuid().optional(),
  areaName: z.string().optional(),
});

export type VisitSiteSummary = z.infer<typeof VisitSiteSummarySchema>;

export const VisitInvoiceSummarySchema = z.object({
  id: z.uuid(),
  number: z.string().nullable(),
  issuedAt: z.string().datetime().nullable(),
});

export type VisitInvoiceSummary = z.infer<typeof VisitInvoiceSummarySchema>;

/** Present when the client signed the service report on screen. */
export const ClientSignatureSummarySchema = z.object({
  signedName: z.string(),
  signedAt: z.string().datetime(),
});

export type ClientSignatureSummary = z.infer<typeof ClientSignatureSummarySchema>;

export const VisitItemSchema = z.object({
  id: z.uuid(),
  siteId: z.uuid(),
  site: VisitSiteSummarySchema,
  visitDate: dateString,
  treatmentType: ServiceTypeSchema,
  chargedAmount: z.number().nonnegative(),
  rateIncludesVat: z.boolean(),
  subscriptionId: z.uuid().nullable(),
  notes: z.string().nullable(),
  status: VisitStatusSchema,
  cancelledAt: z.string().datetime().nullable(),
  cancelledBy: z.uuid().nullable(),
  cancelReason: z.string().nullable(),
  createdBy: z.uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  clientMutationId: z.uuid(),
  employees: z.array(VisitEmployeeSchema).min(1),
  /** Linked invoice id when the visit is on an issued/draft invoice; null otherwise. */
  invoiceId: z.uuid().nullable().optional(),
  /**
   * Linked invoice summary (GET /visits/:id). Null when no invoice_visit row.
   * List responses may omit this; prefer `invoiceId` there.
   */
  invoice: VisitInvoiceSummarySchema.nullable().optional(),
  /**
   * Server-computed: actor may issue an invoice for this visit.
   * UI must not derive this client-side.
   */
  canIssueInvoice: z.boolean().optional(),
  /**
   * Server-computed: actor may email the service report for this visit.
   */
  canEmailServiceReport: z.boolean().optional(),
  /** Client billing email — used to prefill service-report email (GET only). */
  clientEmail: z.string().nullable().optional(),
  /** Cash/card/transfer collected on the visit. Null when nothing was collected. */
  amountCollected: z.number().min(0.01).nullable().optional(),
  paymentMethod: PaymentRecordMethodSchema.nullable().optional(),
  /** Payment row created with the visit, when amountCollected was set. */
  paymentId: z.uuid().nullable().optional(),
  /** Client signature on the service report. Null when the report is unsigned. */
  clientSignature: ClientSignatureSummarySchema.nullable().optional(),
});

export type VisitItem = z.infer<typeof VisitItemSchema>;

/** FIELD/office visit-derived invoice issuance — the server derives all invoice fields. */
export const IssueVisitInvoiceBodySchema = z
  .object({
    /** Offline-sync idempotency key (Task 34). A retry with the same key returns the first result. */
    clientMutationId: z.uuid().optional(),
  })
  .strict();

export type IssueVisitInvoiceBody = z.infer<typeof IssueVisitInvoiceBodySchema>;

export const IssueVisitInvoiceResultSchema = z.object({
  invoiceId: z.uuid(),
  number: z.string(),
  pdfUrl: z.string(),
});

export type IssueVisitInvoiceResult = z.infer<typeof IssueVisitInvoiceResultSchema>;

const emailString = z.string().trim().email().max(320);

/** Optional recipient override for service-report email. */
export const ServiceReportEmailBodySchema = z
  .object({
    to: emailString.optional(),
  })
  .strict();

export type ServiceReportEmailBody = z.infer<typeof ServiceReportEmailBodySchema>;

export const ServiceReportEmailResultSchema = z.object({
  jobId: z.string().min(1),
  /** Present when body.to was used instead of the client billing email. */
  overrideUsed: z.boolean().optional(),
});

export type ServiceReportEmailResult = z.infer<typeof ServiceReportEmailResultSchema>;

/** PNG data URL drawn on the visit screen, plus the representative's name. */
export const ClientSignatureBodySchema = z
  .object({
    signedName: z.string().trim().min(1).max(200),
    image: z.string().trim().min(32).max(400_000),
  })
  .strict();

export type ClientSignatureBody = z.infer<typeof ClientSignatureBodySchema>;

export const ClientSignatureResultSchema = z.object({
  signedName: z.string(),
  signedAt: z.string().datetime(),
});

export type ClientSignatureResult = z.infer<typeof ClientSignatureResultSchema>;

export const VisitListQuerySchema = PageQuerySchema.extend({
  siteId: z.uuid().optional(),
  areaId: z.uuid().optional(),
  employeeId: z.uuid().optional(),
  from: dateString.optional(),
  to: dateString.optional(),
  treatmentType: ServiceTypeSchema.optional(),
  status: VisitStatusSchema.optional(),
});

export type VisitListQuery = z.infer<typeof VisitListQuerySchema>;

export const VisitPageSchema = z.object({
  items: z.array(VisitItemSchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});

export type VisitPage = z.infer<typeof VisitPageSchema>;

function exactlyOneLead(
  employees: { userId: string; role: string }[],
  ctx: z.RefinementCtx,
  path: PropertyKey[],
): void {
  const leads = employees.filter((e) => e.role === "LEAD");
  if (leads.length !== 1) {
    ctx.addIssue({
      code: "custom",
      path,
      message: "employees must include exactly one LEAD",
    });
  }
  const userIds = employees.map((e) => e.userId);
  if (new Set(userIds).size !== userIds.length) {
    ctx.addIssue({
      code: "custom",
      path,
      message: "employees must not contain duplicate userIds",
    });
  }
}

export const CreateVisitBodySchema = z
  .object({
    siteId: z.uuid(),
    visitDate: dateString,
    treatmentType: ServiceTypeSchema,
    /** Required for one-off visits; optional when the site has a current subscription. */
    chargedAmount: z.number().nonnegative().optional(),
    rateIncludesVat: z.boolean().optional(),
    /**
     * When omitted, the actor is recorded as the sole LEAD.
     * When provided, must contain exactly one LEAD (role + userId pairs).
     * Named `employees` (not bare ids) so LEAD vs ASSIST can be expressed —
     * needed for OFFICE recording with a different lead.
     */
    employees: z.array(VisitEmployeeInputSchema).min(1).optional(),
    notes: optionalText(2000),
    clientMutationId: z.uuid(),
    /**
     * Optional collection recorded on the visit. When both are set, the API
     * creates a payment linked to the visit (invoice_id stays null until a
     * later settlement). Must be sent together.
     */
    amountCollected: z.number().min(0.01).optional(),
    paymentMethod: PaymentRecordMethodSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.employees) {
      exactlyOneLead(value.employees, ctx, ["employees"]);
    }
    const hasAmount = value.amountCollected !== undefined;
    const hasMethod = value.paymentMethod !== undefined;
    if (hasAmount !== hasMethod) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCollected"],
        message: "amountCollected and paymentMethod must be provided together",
      });
    }
  });

export type CreateVisitBody = z.infer<typeof CreateVisitBodySchema>;

export const UpdateVisitBodySchema = z
  .object({
    visitDate: dateString.optional(),
    treatmentType: ServiceTypeSchema.optional(),
    chargedAmount: z.number().nonnegative().optional(),
    rateIncludesVat: z.boolean().optional(),
    subscriptionId: z.uuid().nullable().optional(),
    employees: z.array(VisitEmployeeInputSchema).min(1).optional(),
    notes: optionalText(2000),
    amountCollected: z.number().min(0.01).optional(),
    paymentMethod: PaymentRecordMethodSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const keys = Object.keys(value).filter(
      (k) => value[k as keyof typeof value] !== undefined,
    );
    if (keys.length === 0) {
      ctx.addIssue({ code: "custom", message: "At least one field is required" });
    }
    if (value.employees) {
      exactlyOneLead(value.employees, ctx, ["employees"]);
    }
    const hasAmount = value.amountCollected !== undefined;
    const hasMethod = value.paymentMethod !== undefined;
    if (hasAmount !== hasMethod) {
      ctx.addIssue({
        code: "custom",
        path: ["amountCollected"],
        message: "amountCollected and paymentMethod must be provided together",
      });
    }
  });

export type UpdateVisitBody = z.infer<typeof UpdateVisitBodySchema>;

export const CancelVisitBodySchema = z.object({
  cancelReason: z
    .string()
    .trim()
    .min(3, "cancelReason must be at least 3 characters")
    .max(2000),
});

export type CancelVisitBody = z.infer<typeof CancelVisitBodySchema>;
