import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from "@nestjs/common";
import { ApiExcludeEndpoint, ApiParam, ApiTags } from "@nestjs/swagger";
import { SkipThrottle } from "@nestjs/throttler";
import type { FastifyReply } from "fastify";
import { ZodResponse } from "nestjs-zod";
import type { AuthRequestUser } from "../auth/auth.types";
import { Can } from "../auth/decorators/can.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Public } from "../auth/decorators/public.decorator";
import { SkipOriginCheck } from "../auth/decorators/skip-origin-check.decorator";
import {
  PaymentLinkResultDto,
  PaymentLinkStatusDto,
  PublicPaySummaryDto,
} from "./dto/mypos.dto";
import { AppConfigService } from "../config/config.service";
import { MyposService } from "./mypos.service";
import { PAY_TOKEN_PATTERN } from "./pay-token.service";

@ApiTags("mypos")
@Controller("invoices")
export class InvoicePaymentLinkController {
  constructor(@Inject(MyposService) private readonly mypos: MyposService) {}

  /** ADMIN / OFFICE only (`manage Payment`); FIELD has no such ability. */
  @Can("manage", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ZodResponse({ type: PaymentLinkResultDto, status: 201 })
  @Post(":id/payment-link")
  async createPaymentLink(
    @CurrentUser() user: AuthRequestUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<PaymentLinkResultDto> {
    return this.mypos.createPaymentLink(user, id);
  }

  @Can("manage", "Payment")
  @ApiParam({ name: "id", type: String, format: "uuid" })
  @ZodResponse({ type: PaymentLinkStatusDto })
  @Get(":id/payment-link/status")
  async paymentLinkStatus(
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<PaymentLinkStatusDto> {
    return this.mypos.getPaymentLinkStatus(id);
  }
}

@ApiTags("mypos")
@Controller("mypos")
export class MyposWebhookController {
  constructor(
    @Inject(MyposService) private readonly mypos: MyposService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
  ) {}

  /**
   * myPOS `URL_Notify` callback. Public by necessity: authenticity comes from the
   * RSA signature. The body is the raw `application/x-www-form-urlencoded` string
   * (see create-app) because field order is part of the signature. myPOS needs
   * exactly `200` + body `OK`, anything else cancels the transaction.
   */
  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @HttpCode(200)
  @Post("webhook")
  async webhook(
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<string> {
    await this.mypos.handleWebhook(typeof body === "string" ? body : "");
    // Only on success: a text/plain header must not leak onto JSON error bodies.
    reply.header("Content-Type", "text/plain; charset=utf-8");
    return "OK";
  }

  /**
   * Where myPOS sends the customer's browser after checkout (`URL_OK` / `URL_Cancel`).
   * myPOS redirects with a cross-site **POST**, which the SPA host cannot serve (404),
   * so the return URL points here and we bounce to the invoice page with a 303 (GET).
   * Carries no data and changes nothing: the payment itself is recorded only by the
   * signed webhook. The target is built from our own APP_URL, never from input.
   */
  @Public()
  @SkipThrottle()
  @SkipOriginCheck()
  @ApiExcludeEndpoint()
  @Post("return/:result/:invoiceId")
  returnToInvoicePost(
    @Param("result") result: string,
    @Param("invoiceId") invoiceId: string,
    @Res() reply: FastifyReply,
  ): void {
    this.redirectToInvoice(result, invoiceId, reply);
  }

  /** Same as the POST above; some browsers / manual visits arrive with GET. */
  @Public()
  @SkipThrottle()
  @SkipOriginCheck()
  @ApiExcludeEndpoint()
  @Get("return/:result/:invoiceId")
  returnToInvoiceGet(
    @Param("result") result: string,
    @Param("invoiceId") invoiceId: string,
    @Res() reply: FastifyReply,
  ): void {
    this.redirectToInvoice(result, invoiceId, reply);
  }

  private redirectToInvoice(
    result: string,
    invoiceId: string,
    reply: FastifyReply,
  ): void {
    const base = this.config.appUrl.replace(/\/+$/, "");
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      invoiceId,
    );
    const target =
      isUuid && (result === "ok" || result === "cancel")
        ? `${base}/invoices/${invoiceId}?payment=${result}`
        : `${base}/invoices`;
    void reply.redirect(target, 303);
  }
}

/**
 * Public pay page API (`/pay/<token>` in the SPA). No login: the 256-bit token in
 * the invoice e-mail is the credential. It only ever exposes the invoice number,
 * client name and the amount to pay, and can only start a payment, never read or
 * change anything else.
 */
@ApiTags("mypos")
@Controller("pay")
export class PublicPayController {
  constructor(
    @Inject(MyposService) private readonly mypos: MyposService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
  ) {}

  @Public()
  @ApiExcludeEndpoint()
  @ZodResponse({ type: PublicPaySummaryDto })
  @Get(":token")
  async summary(@Param("token") token: string): Promise<PublicPaySummaryDto> {
    return this.mypos.getPublicPaySummary(token);
  }

  /** Signs a fresh myPOS form for the live outstanding balance. */
  @Public()
  @ApiExcludeEndpoint()
  @ZodResponse({ type: PaymentLinkResultDto, status: 201 })
  @Post(":token/checkout")
  async checkout(@Param("token") token: string): Promise<PaymentLinkResultDto> {
    return this.mypos.createPublicCheckout(token);
  }

  /** myPOS `URL_OK` / `URL_Cancel` for pay-page payments: cross-site POST → 303 back to the page. */
  @Public()
  @SkipThrottle()
  @SkipOriginCheck()
  @ApiExcludeEndpoint()
  @Post(":token/return/:result")
  returnPost(
    @Param("token") token: string,
    @Param("result") result: string,
    @Res() reply: FastifyReply,
  ): void {
    this.redirect(token, result, reply);
  }

  @Public()
  @SkipThrottle()
  @SkipOriginCheck()
  @ApiExcludeEndpoint()
  @Get(":token/return/:result")
  returnGet(
    @Param("token") token: string,
    @Param("result") result: string,
    @Res() reply: FastifyReply,
  ): void {
    this.redirect(token, result, reply);
  }

  private redirect(token: string, result: string, reply: FastifyReply): void {
    const base = this.config.appUrl.replace(/\/+$/, "");
    const target =
      PAY_TOKEN_PATTERN.test(token) && (result === "ok" || result === "cancel")
        ? `${base}/pay/${token}?result=${result}`
        : base;
    void reply.redirect(target, 303);
  }
}
