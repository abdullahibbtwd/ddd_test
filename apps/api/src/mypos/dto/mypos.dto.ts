import {
  PaymentLinkResultSchema,
  PaymentLinkStatusSchema,
  PublicPaySummarySchema,
} from "@ddcrm/shared";
import { createZodDto } from "nestjs-zod";

export class PaymentLinkResultDto extends createZodDto(PaymentLinkResultSchema) {}
export class PaymentLinkStatusDto extends createZodDto(PaymentLinkStatusSchema) {}
export class PublicPaySummaryDto extends createZodDto(PublicPaySummarySchema) {}
