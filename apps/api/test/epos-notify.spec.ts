import { describe, expect, it } from "vitest";
import {
  classifyEposStatus,
  eposNotifySignature,
  eposNotifySignatureValid,
  parseEposNotify,
  terminalIsOnline,
} from "../src/mypos/epos-notify";

describe("ePOS MPRNotify", () => {
  const secret = "webhook-secret";
  const body = new URLSearchParams({
    method: "MPRNotify",
    reference_number: "0000000001-ABC",
    amount: "12.50",
    currency: "EUR",
    status: "Success",
    rrn: "517114115174",
  }).toString();

  it("accepts a matching HMAC and rejects a tampered body", () => {
    const signature = eposNotifySignature(secret, body);
    expect(eposNotifySignatureValid(secret, body, signature)).toBe(true);
    expect(eposNotifySignatureValid(secret, body, `sha256=${signature}`)).toBe(true);
    expect(eposNotifySignatureValid(secret, `${body}&x=1`, signature)).toBe(false);
    expect(eposNotifySignatureValid(secret, body, undefined)).toBe(false);
  });

  it("parses MPRNotify and maps statuses", () => {
    const parsed = parseEposNotify(body);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.notify.amount).toBe("12.50");
    expect(parsed.notify.referenceNumber).toBe("0000000001-ABC");
    expect(classifyEposStatus("Success")).toBe("success");
    expect(classifyEposStatus("0")).toBe("success");
    expect(classifyEposStatus("Rejected")).toBe("declined");
    expect(classifyEposStatus("InProgress")).toBe("pending");
    expect(terminalIsOnline("Active")).toBe(true);
    expect(terminalIsOnline("Inactive")).toBe(false);
  });

  it("rejects a body that is not MPRNotify", () => {
    const parsed = parseEposNotify("method=IPCPurchaseNotify&amount=1.00&status=Success");
    expect(parsed.ok).toBe(false);
  });
});
