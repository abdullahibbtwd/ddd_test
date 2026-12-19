import { MyPOSGateway, type MerchantClient } from "mypos-api-gateway";
import { ErrorCode } from "@ddcrm/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { AppException } from "../common/errors/app.exception";
import { AppConfigService } from "../config/config.service";
import { moneyToMinorUnits, terminalIsOnline } from "./epos-notify";

const APP_NAME = "DDCRM";
const APP_VERSION = "1.0.0";
const OPERATOR_CODE = "CRM";

export type EposRemoteTerminal = {
  tid: string;
  label: string;
  online: boolean;
};

export type EposRemotePayment = {
  paymentId: string;
  status: string;
  rrn: string | null;
};

/**
 * Server-side myPOS API Gateway client for ePOS (Carbon Fiscal).
 * Tests replace `mypos-api-gateway` so this never opens a socket in CI.
 */
@Injectable()
export class EposGateway {
  private readonly logger = new Logger(EposGateway.name);
  private client: MerchantClient | null = null;

  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  get configured(): boolean {
    return this.config.eposConfigured;
  }

  assertConfigured(): void {
    if (!this.configured) {
      throw new AppException(
        ErrorCode.MYPOS_NOT_CONFIGURED,
        "myPOS ePOS is not configured",
      );
    }
  }

  async createPayment(input: {
    reference: string;
    amount: string;
    currency: string;
    tid: string;
    description: string;
  }): Promise<EposRemotePayment> {
    this.assertConfigured();
    let result;
    try {
      result = await this.merchant().epos.payments.create({
        referenceNumber: input.reference,
        amount: {
          value: moneyToMinorUnits(input.amount),
          currencyCode: input.currency,
          tip: 0,
        },
        description: input.description,
        terminalId: input.tid,
        appName: APP_NAME,
        appVersion: APP_VERSION,
        operatorCode: OPERATOR_CODE,
      });
    } catch (error) {
      this.fail("create", error);
    }
    if (!result.success) {
      this.fail("create", `${result.status} ${result.statusMessage}`);
    }
    return {
      paymentId: result.paymentId,
      status: result.status,
      rrn: readRrn(result),
    };
  }

  async getPayment(paymentId: string): Promise<EposRemotePayment> {
    this.assertConfigured();
    let result;
    try {
      result = await this.merchant().epos.payments.get(paymentId);
    } catch (error) {
      this.fail("get", error);
    }
    if (!result.success) {
      this.fail("get", `${result.status} ${result.statusMessage}`);
    }
    return {
      paymentId: result.paymentId,
      status: result.status,
      rrn: readRrn(result),
    };
  }

  /** Every terminal on the merchant account (paged). Throws when the gateway errors. */
  async listTerminals(): Promise<EposRemoteTerminal[]> {
    this.assertConfigured();
    const all: EposRemoteTerminal[] = [];
    for (let page = 1; page <= 10; page += 1) {
      let result;
      try {
        result = await this.merchant().epos.terminals.list({ page, size: 100 });
      } catch (error) {
        this.fail("list", error);
      }
      if (!result.success) {
        this.fail("list", `${result.status} ${result.statusMessage}`);
      }
      const batch = result.terminals ?? [];
      for (const terminal of batch) {
        if (!terminal.terminalId) continue;
        all.push({
          tid: terminal.terminalId,
          label: terminal.terminalName?.trim() || terminal.terminalId,
          online: terminalIsOnline(terminal.status),
        });
      }
      if (batch.length < 100) break;
    }
    return all;
  }

  private merchant(): MerchantClient {
    if (!this.client) {
      const gateway = new MyPOSGateway({
        gatewayUrl: this.config.eposGatewayUrl,
        integration: {
          clientId: this.config.eposClientId!,
          clientSecret: this.config.eposClientSecret!,
        },
        partnerId: this.config.eposPartnerId!,
        applicationId: this.config.eposApplicationId!,
        timeout: 20_000,
      });
      this.client = gateway.createClient({
        clientId: this.config.eposMerchantClientId!,
        clientSecret: this.config.eposMerchantClientSecret!,
      });
    }
    return this.client;
  }

  private fail(op: string, error: unknown): never {
    const detail = error instanceof Error ? error.message : String(error);
    this.logger.error(`ePOS ${op} failed: ${detail}`);
    throw new AppException(ErrorCode.EPOS_UNAVAILABLE, "myPOS ePOS is unavailable");
  }
}

function readRrn(value: object): string | null {
  if (!("rrn" in value)) return null;
  const rrn = (value as { rrn?: unknown }).rrn;
  return typeof rrn === "string" && rrn.trim() ? rrn.trim() : null;
}
