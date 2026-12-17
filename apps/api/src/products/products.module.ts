import { Module } from "@nestjs/common";
import { PdfModule } from "../pdf/pdf.module";
import { QueueModule } from "../queue/queue.module";
import { ClientSignatureService } from "./client-signature.service";
import { MonitoringController } from "./monitoring.controller";
import { MonitoringService } from "./monitoring.service";
import { ProductsController } from "./products.controller";
import { ProductsService } from "./products.service";
import { ServiceReportController } from "./service-report.controller";
import { ServiceReportService } from "./service-report.service";
import { VisitProductsController } from "./visit-products.controller";
import { VisitProductsService } from "./visit-products.service";

@Module({
  imports: [PdfModule, QueueModule],
  controllers: [
    ProductsController,
    VisitProductsController,
    MonitoringController,
    ServiceReportController,
  ],
  providers: [
    ProductsService,
    VisitProductsService,
    MonitoringService,
    ServiceReportService,
    ClientSignatureService,
  ],
  exports: [ProductsService, VisitProductsService, MonitoringService, ServiceReportService],
})
export class ProductsModule {}
