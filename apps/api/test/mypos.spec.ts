import { ErrorCode } from "@ddcrm/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Task 32 unit tests. The myPOS SDK is mocked: CI must never call myPOS and
 * must not need real keys. DB-backed flow tests live in mypos-db.spec.ts.
 */
const sdk = vi.hoisted(() => ({
  ctor: vi.fn(),
  checkoutUrl: "https://sdk.example/default/",
  generatePurchaseFields: vi.fn(),
  validateWebhook: vi.fn(),
  failConstruct: false,
}));

vi.mock("mypos-online-checkout", () => ({
  MyPOSClient: class {
    constructor(config: unknown) {
      if (sdk.failConstruct) throw new Error("bad pack");
      sdk.ctor(config);
    }
    get checkoutUrl() {
      return sdk.checkoutUrl;
    }
    generatePurchaseFields = sdk.generatePurchaseFields;
    validateWebhook = sdk.validateWebhook;
  },
}));

import { AppException } from "../src/common/errors/app.exception";
import type { AppConfigService } from "../src/config/config.service";
import {
  isSandboxCheckoutUrl,
  MyposGatewayProvider,
  type MyposGateway,
} from "../src/mypos/mypos-gateway";
import { MyposService } from "../src/mypos/mypos.service";

function configWith(values: { pack?: string; checkoutUrl?: string }): AppConfigService {
  return {
    myposConfigPack: values.pack,
    myposCheckoutUrl: values.checkoutUrl,
    myposNotifyUrl: "https://crm.example/api/mypos/webhook",
    appUrl: "https://crm.example",
  } as unknown as AppConfigService;
}

async function codeOf(fn: () => unknown): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof AppException) return error.body.code;
    throw error;
  }
  throw new Error("expected AppException");
}

describe("MyposGatewayProvider (SDK mocked)", () => {
  beforeEach(() => {
    sdk.ctor.mockReset();
    sdk.failConstruct = false;
    sdk.checkoutUrl = "https://sdk.example/default/";
  });

  it("throws MYPOS_NOT_CONFIGURED when MYPOS_CONFIG_PACK is missing", async () => {
    const provider = new MyposGatewayProvider(configWith({}));
    expect(await codeOf(() => provider.get())).toBe(ErrorCode.MYPOS_NOT_CONFIGURED);
    expect(sdk.ctor).not.toHaveBeenCalled();
  });

  it("throws MYPOS_NOT_CONFIGURED (not a 500) when the pack is malformed", async () => {
    sdk.failConstruct = true;
    const provider = new MyposGatewayProvider(configWith({ pack: "garbage" }));
    expect(await codeOf(() => provider.get())).toBe(ErrorCode.MYPOS_NOT_CONFIGURED);
  });

  it("builds the client once and uses the SDK checkout URL by default", () => {
    const provider = new MyposGatewayProvider(configWith({ pack: "PACK" }));
    const gateway = provider.get();
    expect(provider.get()).toBe(gateway);
    expect(sdk.ctor).toHaveBeenCalledTimes(1);
    expect(sdk.ctor).toHaveBeenCalledWith({ configPack: "PACK", testMode: false });
    expect(gateway.checkoutUrl).toBe("https://sdk.example/default/");
  });

  it("MYPOS_CHECKOUT_URL overrides the SDK URL; checkout-test selects sandbox mode", () => {
    const url = "https://www.mypos.com/vmp/checkout-test/";
    const gateway = new MyposGatewayProvider(
      configWith({ pack: "PACK", checkoutUrl: url }),
    ).get();
    expect(gateway.checkoutUrl).toBe(url);
    expect(sdk.ctor).toHaveBeenCalledWith({ configPack: "PACK", testMode: true });
  });

  it("isSandboxCheckoutUrl only matches checkout-test", () => {
    expect(isSandboxCheckoutUrl("https://www.mypos.com/vmp/checkout-test")).toBe(true);
    expect(isSandboxCheckoutUrl("https://www.mypos.com/vmp/checkout-test/")).toBe(true);
    expect(isSandboxCheckoutUrl("https://www.mypos.com/vmp/checkout/")).toBe(false);
    expect(isSandboxCheckoutUrl(undefined)).toBe(false);
  });
});

describe("MyposService.handleWebhook (SDK mocked)", () => {
  const validate = vi.fn();
  const gateway: MyposGateway = {
    checkoutUrl: "https://sdk.example/",
    generatePurchaseFields: vi.fn(),
    validateWebhook: validate,
  };
  // Prisma is never reached by these cases (they all exit before recordPayment).
  const prisma = new Proxy(
    {},
    {
      get() {
        throw new Error("prisma must not be touched");
      },
    },
  );
  const service = new MyposService(
    prisma as never,
    configWith({}),
    {} as never,
    { get: () => gateway } as unknown as MyposGatewayProvider,
  );

  const valid = {
    isValid: true,
    method: "IPCPurchaseNotify",
    orderId: "1000000001",
    amount: 12,
    currency: "EUR",
    transactionRef: "TRN1",
    rawFields: {} as Record<string, string>,
  };

  beforeEach(() => validate.mockReset());

  it("rejects an invalid signature with 400 VALIDATION_FAILED", async () => {
    validate.mockReturnValue({ ...valid, isValid: false });
    expect(await codeOf(() => service.handleWebhook("a=1&Signature=x"))).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });

  it("passes fields to the SDK in wire order, URL-decoded, duplicates kept", async () => {
    validate.mockReturnValue({ ...valid, method: "IPCPurchaseRollback" });
    await service.handleWebhook(
      "IPCmethod=IPCPurchaseNotify&Z=1&A=hello+world%21&Z=2&Signature=sig",
    );
    const form = validate.mock.calls[0]![0] as FormData;
    expect([...form.entries()]).toEqual([
      ["IPCmethod", "IPCPurchaseNotify"],
      ["Z", "1"],
      ["A", "hello world!"],
      ["Z", "2"],
      ["Signature", "sig"],
    ]);
  });

  it("ignores IPCPurchaseRollback (nothing was recorded, answer OK)", async () => {
    validate.mockReturnValue({ ...valid, method: "IPCPurchaseRollback" });
    expect(await service.handleWebhook("x=1")).toEqual({
      kind: "ignored",
      reason: "IPCPurchaseRollback",
    });
  });

  it("ignores a notify whose PaymentStatus is not 1", async () => {
    validate.mockReturnValue({ ...valid, rawFields: { PaymentStatus: "3" } });
    expect(await service.handleWebhook("x=1")).toMatchObject({ kind: "ignored" });
  });

  it("rejects a signed notify without IPC_Trnref or amount (400)", async () => {
    validate.mockReturnValue({ ...valid, transactionRef: undefined });
    expect(await codeOf(() => service.handleWebhook("x=1"))).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
    validate.mockReturnValue({ ...valid, amount: 0 });
    expect(await codeOf(() => service.handleWebhook("x=1"))).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });
});
