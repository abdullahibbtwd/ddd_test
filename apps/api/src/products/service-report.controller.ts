import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import { ApiBody, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { FastifyReply } from "fastify";
import { ZodResponse } from "nestjs-zod";
import type { AuthRequestUser } from "../auth/auth.types";
import { Can } from "../auth/decorators/can.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import {
  ServiceReportEmailBodyDto,
  ServiceReportEmailResultDto,
  ServiceReportQueryDto,
} from "./dto/products.dto";
import { ServiceReportService } from "./service-report.service";

@ApiTags("service-reports")
@Controller("visits")
export class ServiceReportController {
  constructor(
    @Inject(ServiceReportService) private readonly reports: ServiceReportService,
  ) {}

  @Can("read", "Visit")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiQuery({ name: "copy", required: false, type: String })
  @Get(":id/service-report")
  async getReport(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Query() _query: ServiceReportQueryDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { buffer, filename } = await this.reports.render(user, id);
    void reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `inline; filename="${filename}"`)
      .send(buffer);
  }

  @Can("email", "ServiceReport")
  @HttpCode(202)
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiBody({ type: ServiceReportEmailBodyDto })
  @ZodResponse({ type: ServiceReportEmailResultDto })
  @Post(":id/service-report/email")
  async emailReport(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ServiceReportEmailBodyDto,
  ): Promise<ServiceReportEmailResultDto> {
    return this.reports.enqueueEmail(user, id, body);
  }
}
