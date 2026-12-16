import { createId } from "@ddcrm/shared";
import { Inject, Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { AppConfigService } from "../config/config.service";
import { PrismaService } from "../prisma/prisma.service";

/** 32 random bytes, base64url: 43 chars, 256 bits of entropy. */
export const PAY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function newPayToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Tokens behind the public pay page (`<APP_URL>/pay/<token>`). One per invoice,
 * created lazily the first time a link is generated or an invoice e-mail asks
 * for one. Kept separate from MyposService so the e-mail worker can use it
 * without the myPOS gateway.
 */
@Injectable()
export class PayTokenService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AppConfigService) private readonly config: AppConfigService,
  ) {}

  /** Whether the myPOS gateway is configured at all (`MYPOS_CONFIG_PACK`). */
  get gatewayConfigured(): boolean {
    return Boolean(this.config.myposConfigPack);
  }

  payUrl(token: string): string {
    return `${this.config.appUrl.replace(/\/+$/, "")}/pay/${token}`;
  }

  async find(invoiceId: string): Promise<string | null> {
    const row = await this.prisma.invoicePayToken.findUnique({
      where: { invoiceId },
      select: { token: true },
    });
    return row?.token ?? null;
  }

  /** Returns the invoice's token, creating it (attributed to `createdById`) if needed. */
  async ensure(invoiceId: string, createdById: string): Promise<string> {
    const existing = await this.find(invoiceId);
    if (existing) return existing;
    try {
      const row = await this.prisma.invoicePayToken.create({
        data: { id: createId(), invoiceId, token: newPayToken(), createdById },
        select: { token: true },
      });
      return row.token;
    } catch (error) {
      // Concurrent creator won the unique(invoice_id) race.
      const winner = await this.find(invoiceId);
      if (winner) return winner;
      throw error;
    }
  }

  /** Resolves a token to its invoice + the user payments are attributed to. */
  async resolve(
    token: string,
  ): Promise<{ invoiceId: string; createdById: string } | null> {
    if (!PAY_TOKEN_PATTERN.test(token)) return null;
    const row = await this.prisma.invoicePayToken.findUnique({
      where: { token },
      select: { invoiceId: true, createdById: true },
    });
    return row ?? null;
  }
}
