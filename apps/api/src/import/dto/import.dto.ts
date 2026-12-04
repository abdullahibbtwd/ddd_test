import {
  ImportBatchSummarySchema,
  ImportReviewListResponseSchema,
  ImportReviewRowSchema,
  ResolveImportReviewBodySchema,
  ResolveImportReviewResponseSchema,
} from "@ddcrm/shared";
import { createZodDto } from "nestjs-zod";

export class ImportBatchSummaryDto extends createZodDto(ImportBatchSummarySchema) {}
export class ImportReviewRowDto extends createZodDto(ImportReviewRowSchema) {}
export class ImportReviewListResponseDto extends createZodDto(
  ImportReviewListResponseSchema,
) {}
export class ResolveImportReviewBodyDto extends createZodDto(
  ResolveImportReviewBodySchema,
) {}
export class ResolveImportReviewResponseDto extends createZodDto(
  ResolveImportReviewResponseSchema,
) {}
