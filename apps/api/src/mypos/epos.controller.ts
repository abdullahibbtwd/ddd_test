import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from "@nestjs/common";
import { ApiBody, ApiExcludeEndpoint, ApiParam, ApiTags } from "@nestjs/swagger";
import { SkipThrottle } from "@nestjs/throttler";
import { ZodResponse } from "nestjs-zod";
import type { AuthRequestUser } from "../auth/auth.types";
import { Can } from "../auth/decorators/can.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { SkipOriginCheck } from "../auth/decorators/skip-origin-check.decorator";
import {
  EposMyTerminalListDto,
  EposPaymentPollDto,
  EposPaymentStartDto,
  EposPaymentStartedDto,
  EposTerminalCreateDto,
  EposTerminalDto,
  EposTerminalListDto,
  EposTerminalSyncDto,
  EposTerminalUpdateDto,
} from "./dto/epos.dto";
import { EposPaymentsService } from "./epos-payments.service";
import { EposTerminalsService } from "./epos-terminals.service";

@ApiTags("mypos")
@Controller("invoices")
export class InvoiceEposController {
  constructor(@Inject(EposPaymentsService) private readonly payments: EposPaymentsService) {}

  /** Sends the outstanding balance to the caller's Carbon Fiscal terminal. */
  @Can("create", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiBody({ type: EposPaymentStartDto })
  @ZodResponse({ type: EposPaymentStartedDto, status: 201 })
  @HttpCode(201)
  @Post(":id/epos-payment")
  startEposPayment(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: EposPaymentStartDto,
  ): Promise<EposPaymentStartedDto> {
    return this.payments.start(user, id, body.terminalId);
  }

  /** Poll fallback when MPRNotify has not arrived yet. */
  @Can("read", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ZodResponse({ type: EposPaymentPollDto })
  @Get(":id/epos-payment/status")
  eposPaymentStatus(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<EposPaymentPollDto> {
    return this.payments.status(user, id);
  }
}

@ApiTags("mypos")
@Controller("mypos")
export class MyposTerminalsController {
  constructor(@Inject(EposTerminalsService) private readonly terminals: EposTerminalsService) {}

  @Can("manage", "Payment")
  @ZodResponse({ type: EposTerminalListDto })
  @Get("terminals")
  listTerminals(): Promise<EposTerminalListDto> {
    return this.terminals.list();
  }

  /** Terminals the signed-in user may charge, online ones first. */
  @Can("read", "Payment")
  @ZodResponse({ type: EposMyTerminalListDto })
  @Get("my-terminals")
  myTerminals(@CurrentUser() user: AuthRequestUser): Promise<EposMyTerminalListDto> {
    return this.terminals.myTerminals(user);
  }

  @Can("manage", "Payment")
  @ApiBody({ type: EposTerminalCreateDto })
  @ZodResponse({ type: EposTerminalDto, status: 201 })
  @HttpCode(201)
  @Post("terminals")
  createTerminal(
    @CurrentUser() user: AuthRequestUser,
    @Body() body: EposTerminalCreateDto,
  ): Promise<EposTerminalDto> {
    return this.terminals.create(user, body);
  }

  @Can("manage", "Payment")
  @ZodResponse({ type: EposTerminalSyncDto, status: 200 })
  @HttpCode(200)
  @Post("terminals/sync")
  syncTerminals(): Promise<EposTerminalSyncDto> {
    return this.terminals.sync();
  }

  @Can("manage", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ApiBody({ type: EposTerminalUpdateDto })
  @ZodResponse({ type: EposTerminalDto })
  @Patch("terminals/:id")
  updateTerminal(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: EposTerminalUpdateDto,
  ): Promise<EposTerminalDto> {
    return this.terminals.update(id, body);
  }

  /** Deactivates the terminal. The row is kept. */
  @Can("manage", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ZodResponse({ type: EposTerminalDto })
  @Delete("terminals/:id")
  deactivateTerminal(@Param("id", ParseUUIDPipe) id: string): Promise<EposTerminalDto> {
    return this.terminals.deactivate(id);
  }
}

@ApiTags("mypos")
@Controller("mypos")
export class EposWebhookController {
  constructor(@Inject(EposPaymentsService) private readonly payments: EposPaymentsService) {}

  /**
   * MPRNotify from myPOS when the customer finishes on the Carbon Fiscal.
   * Public: authenticity is the HMAC in `X-MyPOS-Signature` over the raw form body.
   */
  @Public()
  @SkipThrottle()
  @SkipOriginCheck()
  @ApiExcludeEndpoint()
  @HttpCode(200)
  @Post("epos-webhook")
  async eposWebhook(
    @Body() body: unknown,
    @Headers("x-mypos-signature") signature?: string,
  ): Promise<{ ok: true }> {
    await this.payments.handleNotify(typeof body === "string" ? body : "", signature);
    return { ok: true };
  }
}
