import {
  Body,
  Controller,
  Delete,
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
  ClientSignatureBodyDto,
  ClientSignatureResultDto,
  ServiceReportEmailBodyDto,
  ServiceReportEmailResultDto,
  ServiceReportQueryDto,
} from "./dto/products.dto";
import { ClientSignatureService } from "./client-signature.service";
import { ServiceReportService } from "./service-report.service";

@ApiTags("service-reports")
@Controller("visits")
export class ServiceReportController {
  constructor(
    @Inject(ServiceReportService) private readonly reports: ServiceReportService,
    @Inject(ClientSignatureService) private readonly signatures: ClientSignatureService,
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

  @Can("read", "Visit")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @Get(":id/client-signature")
  async getSignature(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { buffer } = await this.signatures.readPng(user, id);
    void reply
      .header("Content-Type", "image/png")
      .header("Cache-Control", "private, no-store")
      .send(buffer);
  }

  @Can("update", "Visit")
  @HttpCode(200)
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiBody({ type: ClientSignatureBodyDto })
  @ZodResponse({ type: ClientSignatureResultDto })
  @Post(":id/client-signature")
  async saveSignature(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: ClientSignatureBodyDto,
  ): Promise<ClientSignatureResultDto> {
    return this.signatures.save(user, id, body);
  }

  @Can("update", "Visit")
  @HttpCode(204)
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @Delete(":id/client-signature")
  async removeSignature(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.signatures.remove(user, id);
  }
}
