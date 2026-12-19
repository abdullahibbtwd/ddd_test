import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { PaymentsModule } from "../payments/payments.module";
import { EposGateway } from "./epos-gateway";
import { EposPaymentsService } from "./epos-payments.service";
import { EposTerminalsService } from "./epos-terminals.service";
import {
  EposWebhookController,
  InvoiceEposController,
  MyposTerminalsController,
} from "./epos.controller";
import { MyposGatewayProvider } from "./mypos-gateway";
import {
  InvoicePaymentLinkController,
  MyposWebhookController,
  PublicPayController,
} from "./mypos.controller";
import { MyposService } from "./mypos.service";
import { PayTokenService } from "./pay-token.service";

@Module({
  imports: [PaymentsModule, MailModule],
  controllers: [
    InvoicePaymentLinkController,
    MyposWebhookController,
    PublicPayController,
    InvoiceEposController,
    MyposTerminalsController,
    EposWebhookController,
  ],
  providers: [
    MyposService,
    MyposGatewayProvider,
    PayTokenService,
    EposGateway,
    EposTerminalsService,
    EposPaymentsService,
  ],
  exports: [MyposService, PayTokenService],
})
export class MyposModule {}
