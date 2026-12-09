import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { ApiConsumes, ApiParam, ApiTags } from "@nestjs/swagger";
import { ErrorCode } from "@ddcrm/shared";
import "@fastify/multipart";
import type { FastifyReply, FastifyRequest } from "fastify";
import { ZodResponse } from "nestjs-zod";
import { Can } from "../auth/decorators/can.decorator";
import { AppException } from "../common/errors/app.exception";
import { ImportBatchSummaryDto } from "./dto/import.dto";
import { ImportService } from "./import.service";

@ApiTags("import")
@Controller("import/rambo")
export class ImportController {
  constructor(@Inject(ImportService) private readonly imports: ImportService) {}

  @Can("manage", "Setting")
  @ApiConsumes("multipart/form-data")
  @ZodResponse({ type: ImportBatchSummaryDto })
  @Post("dry-run")
  async dryRun(@Req() req: FastifyRequest): Promise<ImportBatchSummaryDto> {
    const data = await req.file();
    if (!data) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Missing multipart file field");
    }

    const filename = data.filename || "upload.xlsx";
    if (!filename.toLowerCase().endsWith(".xlsx")) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "File must be .xlsx");
    }

    const buffer = await data.toBuffer();
    if (buffer.length === 0) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, "Uploaded file is empty");
    }

    return this.imports.dryRun(buffer, filename);
  }

  @Can("manage", "Setting")
  @ZodResponse({ type: ImportBatchSummaryDto })
  @Get("latest")
  async getLatest(): Promise<ImportBatchSummaryDto> {
    const latest = await this.imports.getLatest();
    if (!latest) {
      throw new AppException(ErrorCode.NOT_FOUND, "No import batches yet");
    }
    return latest;
  }

  @Can("manage", "Setting")
  @ApiParam({ name: "batchId", type: String, format: "uuid" })
  @ZodResponse({ type: ImportBatchSummaryDto })
  @Get(":batchId")
  async getSummary(@Param("batchId") batchId: string): Promise<ImportBatchSummaryDto> {
    return this.imports.getSummary(batchId);
  }

  @Can("manage", "Setting")
  @ApiParam({ name: "batchId", type: String, format: "uuid" })
  @Get(":batchId/review.csv")
  @Header("Content-Type", "text/csv; charset=utf-8")
  async reviewCsv(
    @Param("batchId") batchId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const csv = await this.imports.buildReviewCsv(batchId);
    reply
      .header("Content-Type", "text/csv; charset=utf-8")
      .header(
        "Content-Disposition",
        `attachment; filename="import-review-${batchId}.csv"`,
      )
      .send(csv);
  }

  @Can("manage", "Setting")
  @ApiParam({ name: "batchId", type: String, format: "uuid" })
  @ZodResponse({ type: ImportBatchSummaryDto })
  @Post(":batchId/commit")
  async commit(@Param("batchId") batchId: string): Promise<ImportBatchSummaryDto> {
    return this.imports.commit(batchId);
  }

  @Can("manage", "Setting")
  @ApiParam({ name: "batchId", type: String, format: "uuid" })
  @ZodResponse({ type: ImportBatchSummaryDto })
  @Post(":batchId/rollback")
  async rollback(@Param("batchId") batchId: string): Promise<ImportBatchSummaryDto> {
    return this.imports.rollback(batchId);
  }
}
