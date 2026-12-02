import { Body, Controller, Get, Inject, Patch } from "@nestjs/common";
import { ApiBody, ApiTags } from "@nestjs/swagger";
import { ZodResponse } from "nestjs-zod";
import type { AuthRequestUser } from "../auth/auth.types";
import { Can } from "../auth/decorators/can.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { CompanyProfileService } from "./company-profile.service";
import { CompanyProfileItemDto, CompanyProfileUpdateDto } from "./dto/company-profile.dto";

@ApiTags("company-profile")
@Controller("company-profile")
export class CompanyProfileController {
  constructor(
    @Inject(CompanyProfileService) private readonly companyProfile: CompanyProfileService,
  ) {}

  @Can("manage", "CompanyProfile")
  @ZodResponse({ type: CompanyProfileItemDto })
  @Get()
  async get(): Promise<CompanyProfileItemDto> {
    return this.companyProfile.get();
  }

  @Can("manage", "CompanyProfile")
  @ApiBody({ type: CompanyProfileUpdateDto })
  @ZodResponse({ type: CompanyProfileItemDto })
  @Patch()
  async update(
    @CurrentUser() user: AuthRequestUser,
    @Body() body: CompanyProfileUpdateDto,
  ): Promise<CompanyProfileItemDto> {
    return this.companyProfile.update(user, body);
  }
}
