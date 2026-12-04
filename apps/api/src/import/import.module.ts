import { Module } from "@nestjs/common";
import { ImportController } from "./import.controller";
import { ImportReviewController } from "./import-review.controller";
import { ImportService } from "./import.service";

@Module({
  controllers: [ImportController, ImportReviewController],
  providers: [ImportService],
  exports: [ImportService],
})
export class ImportModule {}
