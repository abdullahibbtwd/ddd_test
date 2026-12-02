import { Module } from "@nestjs/common";
import { PrismaModule } from "../prisma/prisma.module";
import { QueueModule } from "../queue/queue.module";
import { NotificationSweepService } from "./notification-sweep.service";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

@Module({
  imports: [PrismaModule, QueueModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationSweepService],
  exports: [NotificationSweepService],
})
export class NotificationsModule {}
