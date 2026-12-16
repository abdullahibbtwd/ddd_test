import { Module } from "@nestjs/common";
import { InvoicesModule } from "../invoices/invoices.module";
import { MailModule } from "../mail/mail.module";
import { MyposModule } from "../mypos/mypos.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { PaymentsModule } from "../payments/payments.module";
import { ProductsModule } from "../products/products.module";
import { QueueModule } from "../queue/queue.module";
import { StorageModule } from "../storage/storage.module";
import { DefaultProcessor } from "./default.processor";
import { EmailProcessor } from "./email.processor";
import { InvoiceEmailProcessor } from "./invoice-email.processor";
import { NotificationProcessor } from "./notification.processor";
import { PaymentReminderProcessor } from "./payment-reminder.processor";
import { RegisterRepeatableJobs } from "./register-repeatable-jobs";
import { ServiceReportEmailProcessor } from "./service-report-email.processor";

@Module({
  imports: [
    QueueModule,
    MailModule,
    StorageModule,
    InvoicesModule,
    PaymentsModule,
    MyposModule,
    NotificationsModule,
    ProductsModule,
  ],
  providers: [
    DefaultProcessor,
    EmailProcessor,
    InvoiceEmailProcessor,
    PaymentReminderProcessor,
    NotificationProcessor,
    ServiceReportEmailProcessor,
    RegisterRepeatableJobs,
  ],
})
export class ProcessorsModule {}