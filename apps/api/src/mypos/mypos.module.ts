import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { PaymentsModule } from "../payments/payments.module";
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
  ],
  providers: [MyposService, MyposGatewayProvider, PayTokenService],
  exports: [MyposService, PayTokenService],
})
export class MyposModule {}
