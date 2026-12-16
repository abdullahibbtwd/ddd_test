import { ErrorCode } from "@ddcrm/shared";
import { CanActivate, ExecutionContext, Inject, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { FastifyRequest } from "fastify";
import { AppException } from "../../common/errors/app.exception";
import { AppConfigService } from "../../config/config.service";
import { SKIP_ORIGIN_CHECK_KEY } from "../decorators/skip-origin-check.decorator";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

@Injectable()
export class OriginGuard implements CanActivate {
  constructor(
    @Inject(AppConfigService) private readonly config: AppConfigService,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    if (!MUTATING.has(request.method.toUpperCase())) {
      return true;
    }

    const skip = this.reflector.getAllAndOverride<boolean | undefined>(
      SKIP_ORIGIN_CHECK_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (skip) {
      return true;
    }

    const origin = request.headers.origin;
    if (!origin) {
      return true;
    }

    if (!this.config.allowedOrigins.includes(origin)) {
      throw new AppException(ErrorCode.FORBIDDEN, "Origin not allowed");
    }

    return true;
  }
}
