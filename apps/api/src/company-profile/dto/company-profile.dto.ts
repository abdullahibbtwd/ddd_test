import { CompanyProfileItemSchema, CompanyProfileUpdateSchema } from "@ddcrm/shared";
import { createZodDto } from "nestjs-zod";

export class CompanyProfileItemDto extends createZodDto(CompanyProfileItemSchema) {}
export class CompanyProfileUpdateDto extends createZodDto(CompanyProfileUpdateSchema) {}
