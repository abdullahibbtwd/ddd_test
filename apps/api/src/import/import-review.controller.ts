import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import { ApiBody, ApiParam, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import { Can } from "../auth/decorators/can.decorator";
import {
  ImportReviewListResponseDto,
  ResolveImportReviewBodyDto,
  ResolveImportReviewResponseDto,
} from "./dto/import.dto";
import { ImportService } from "./import.service";

@ApiTags("import")
@Controller("import/review")
export class ImportReviewController {
  constructor(@Inject(ImportService) private readonly imports: ImportService) {}

  @Can("manage", "Setting")
  @ZodResponse({ type: ImportReviewListResponseDto })
  @Get()
  async list(): Promise<ImportReviewListResponseDto> {
    return this.imports.listReview();
  }

  @Can("manage", "Setting")
  @HttpCode(200)
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiBody({ type: ResolveImportReviewBodyDto })
  @ZodResponse({ type: ResolveImportReviewResponseDto })
  @Post(":id/resolve")
  async resolve(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ResolveImportReviewBodyDto,
  ): Promise<ResolveImportReviewResponseDto> {
    return this.imports.resolveReview(id, body);
  }
}
