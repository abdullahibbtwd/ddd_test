import { ErrorCode } from "@ddcrm/shared";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { MyPOSClient } from "mypos-online-checkout";
import { AppException } from "../common/errors/app.exception";
import { AppConfigService } from "../config/config.service";

/** Item line of the myPOS purchase cart. */
export type MyposCartItem = {
  article: string;
  quantity: number;
  price: number;
  amount: number;
};

export type MyposPurchaseConfig = {
  urlOk: string;
  urlCancel: string;
  urlNotify: string;
  currency: string;
  language?: string;
  note?: string;
};

export type MyposWebhookResult = {
  isValid: boolean;
  method: string;
  orderId: string;
  amount: number;
  currency: string;
  transactionRef?: string;
  rawFields: Record<string, string>;
};

/**
 * The subset of `mypos-online-checkout` the app uses. Unit tests provide a fake
 * implementation so CI never touches myPOS (or needs real keys).
 */
export interface MyposGateway {
  /** Hosted checkout URL the signed form is POSTed to. */
  readonly checkoutUrl: string;
  generatePurchaseFields(
    cart: { items: MyposCartItem[] },
    orderId: string,
    config: MyposPurchaseConfig,
  ): Record<string, string>;
  validateWebhook(formData: FormData): MyposWebhookResult;
}

/** Sandbox checkout hosts contain `checkout-test`; everything else is production. */
export function isSandboxCheckoutUrl(url: string | undefined): boolean {
  return url !== undefined && /\/checkout-test\/?$/.test(url.trim());
}

/**
 * Lazily builds the myPOS SDK client from env. Lazy so a missing / malformed
 * pack never prevents the API from booting — only the myPOS endpoints fail.
 */
@Injectable()
export class MyposGatewayProvider {
  private readonly logger = new Logger(MyposGatewayProvider.name);
  private gateway: MyposGateway | null = null;

  constructor(@Inject(AppConfigService) private readonly config: AppConfigService) {}

  get(): MyposGateway {
    if (this.gateway) return this.gateway;

    const configPack = this.config.myposConfigPack;
    if (!configPack) {
      throw new AppException(
        ErrorCode.MYPOS_NOT_CONFIGURED,
        "myPOS is not configured (MYPOS_CONFIG_PACK is missing)",
      );
    }

    const overrideUrl = this.config.myposCheckoutUrl?.trim();
    let client: MyPOSClient;
    try {
      client = new MyPOSClient({
        configPack,
        // Only selects the SDK's default checkout URL; the explicit
        // MYPOS_CHECKOUT_URL below always wins.
        testMode: isSandboxCheckoutUrl(overrideUrl),
      });
    } catch (error) {
      this.logger.error(
        `Invalid MYPOS_CONFIG_PACK: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new AppException(
        ErrorCode.MYPOS_NOT_CONFIGURED,
        "myPOS configuration pack is invalid",
      );
    }

    const checkoutUrl = overrideUrl || client.checkoutUrl;
    this.gateway = {
      checkoutUrl,
      generatePurchaseFields: (cart, orderId, config) =>
        client.generatePurchaseFields(cart, orderId, config),
      validateWebhook: (formData) => client.validateWebhook(formData),
    };
    return this.gateway;
  }
}
