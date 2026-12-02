import { Module } from "@nestjs/common";
import { VisitsController } from "./visits.controller";
import { VisitInvoiceService } from "./visit-invoice.service";
import { VisitsService } from "./visits.service";

@Module({
  controllers: [VisitsController],
  providers: [VisitsService, VisitInvoiceService],
  exports: [VisitsService, VisitInvoiceService],
})
export class VisitsModule {}
