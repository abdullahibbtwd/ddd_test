import {
  EposMyTerminalListSchema,
  EposPaymentPollSchema,
  EposPaymentStartSchema,
  EposPaymentStartedSchema,
  EposTerminalCreateSchema,
  EposTerminalListSchema,
  EposTerminalSchema,
  EposTerminalSyncSchema,
  EposTerminalUpdateSchema,
} from "@ddcrm/shared";
import { createZodDto } from "nestjs-zod";

export class EposTerminalDto extends createZodDto(EposTerminalSchema) {}
export class EposTerminalListDto extends createZodDto(EposTerminalListSchema) {}
export class EposTerminalCreateDto extends createZodDto(EposTerminalCreateSchema) {}
export class EposTerminalUpdateDto extends createZodDto(EposTerminalUpdateSchema) {}
export class EposTerminalSyncDto extends createZodDto(EposTerminalSyncSchema) {}
export class EposMyTerminalListDto extends createZodDto(EposMyTerminalListSchema) {}
export class EposPaymentStartDto extends createZodDto(EposPaymentStartSchema) {}
export class EposPaymentStartedDto extends createZodDto(EposPaymentStartedSchema) {}
export class EposPaymentPollDto extends createZodDto(EposPaymentPollSchema) {}
