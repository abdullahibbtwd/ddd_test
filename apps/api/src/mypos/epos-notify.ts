import { createHmac, timingSafeEqual } from "node:crypto";

/** Body of an MPRNotify posted as `application/x-www-form-urlencoded`. */
export type EposNotify = {
  referenceNumber: string;
  paymentId: string | null;
  tid: string | null;
  /** Decimal string with 2 places, e.g. `12.50`. */
  amount: string;
  currency: string;
  /** ePOS payment status (`Success`, `Rejected`, …) or a legacy MPR code (`0`). */
  status: string;
  rrn: string | null;
};

export type ParsedEposNotify =
  | { ok: true; notify: EposNotify }
  | { ok: false; message: string };

/** Hex HMAC-SHA256 of the raw body. This is the value of `X-MyPOS-Signature`. */
export function eposNotifySignature(secret: string, rawBody: string): string {
  return createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function eposNotifySignatureValid(
  secret: string,
  rawBody: string,
  header: string | undefined,
): boolean {
  if (!header) return false;
  const provided = header.trim().toLowerCase().replace(/^sha256=/, "");
  if (!/^[0-9a-f]+$/.test(provided)) return false;
  const expected = eposNotifySignature(secret, rawBody);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Parses MPRNotify. Field order does not matter for the HMAC (the signature
 * covers the raw body bytes), unlike the online-checkout RSA signature.
 */
export function parseEposNotify(raw: string): ParsedEposNotify {
  const params = new URLSearchParams(raw);
  const method = params.get("method") ?? params.get("IPCmethod");
  if (method !== "MPRNotify") {
    return { ok: false, message: "Expected MPRNotify" };
  }
  const referenceNumber = (params.get("reference_number") ?? params.get("referenceNumber") ?? "").trim();
  const paymentId = (params.get("payment_id") ?? params.get("paymentId") ?? "").trim() || null;
  if (!referenceNumber && !paymentId) {
    return { ok: false, message: "Missing reference" };
  }
  const amount = (params.get("amount") ?? "").trim();
  if (!/^\d+\.\d{2}$/.test(amount)) {
    return { ok: false, message: "Invalid amount" };
  }
  const status = (params.get("status") ?? "").trim();
  if (!status) {
    return { ok: false, message: "Missing status" };
  }
  return {
    ok: true,
    notify: {
      referenceNumber,
      paymentId,
      tid: (params.get("tid") ?? "").trim() || null,
      amount,
      currency: (params.get("currency") ?? "EUR").trim() || "EUR",
      status,
      rrn: (params.get("rrn") ?? "").trim() || null,
    },
  };
}

/** ePOS `status` (and the old MPR `0` = OK) folded into our row status. */
export function classifyEposStatus(
  status: string,
): "pending" | "success" | "declined" | "cancelled" | "failed" {
  switch (status.trim()) {
    case "Success":
    case "0":
      return "success";
    case "InProgress":
    case "1A":
    case "55":
    case "65":
    case "70":
      return "pending";
    case "Rejected":
    case "Declined":
      return "declined";
    case "Canceled":
    case "Cancelled":
      return "cancelled";
    default:
      return "failed";
  }
}

/** Active / Online from the ePOS terminal list is shown as online. */
export function terminalIsOnline(status: string | undefined): boolean {
  const value = (status ?? "").trim().toLowerCase();
  return value === "online" || value === "active" || value === "connected";
}

/** EUR `12.50` → minor units `1250`, which is what ePOS `amount.value` expects. */
export function moneyToMinorUnits(amount: string): number {
  const [whole, frac] = amount.split(".");
  if (!/^\d+$/.test(whole ?? "") || !/^\d{2}$/.test(frac ?? "")) {
    throw new Error(`Invalid money: ${amount}`);
  }
  return Number(whole) * 100 + Number(frac);
}
