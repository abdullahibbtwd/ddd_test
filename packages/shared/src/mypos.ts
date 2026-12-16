import { z } from "zod";

/**
 * myPOS online payment links (Task 32).
 *
 * myPOS hosted checkout is started by POSTing a signed HTML form from the
 * browser, so a "link" is really `{ checkoutUrl, fields }`. The fields carry the
 * RSA signature and are produced server-side only.
 */
const moneyString = z.string().regex(/^\d+\.\d{2}$/);

export const PaymentLinkResultSchema = z.object({
  /** Signed hidden form fields (includes `Signature`). */
  fields: z.record(z.string(), z.string()),
  /** myPOS hosted checkout URL the form must be POSTed to. */
  checkoutUrl: z.string().url(),
  /** Outstanding balance the link was generated for (EUR, 2 decimals). */
  amount: moneyString,
  invoiceNumber: z.string(),
  /**
   * Public pay page for this invoice (`<APP_URL>/pay/<token>`). This is the URL
   * that goes into e-mails: it always charges the live outstanding balance.
   */
  payUrl: z.string().url(),
});
export type PaymentLinkResult = z.infer<typeof PaymentLinkResultSchema>;

export const PaymentLinkStatusSchema = z.object({
  invoiceNumber: z.string(),
  /** Current outstanding balance of the invoice. */
  outstanding: moneyString,
  linkGenerated: z.boolean(),
  /** False when MYPOS_CONFIG_PACK is not set: the whole feature is unavailable. */
  gatewayConfigured: z.boolean(),
  /** Public pay page URL, or null until a link was generated / e-mailed. */
  payUrl: z.string().url().nullable(),
  /** Most recent link, or null when none was ever generated. */
  lastLink: z
    .object({
      id: z.string().uuid(),
      amount: moneyString,
      createdAt: z.string().datetime(),
      /** True once the myPOS webhook confirmed the payment for this link. */
      paid: z.boolean(),
      paidAt: z.string().datetime().nullable(),
      transactionRef: z.string().nullable(),
    })
    .nullable(),
});
export type PaymentLinkStatus = z.infer<typeof PaymentLinkStatusSchema>;

/**
 * Public pay page (`/pay/<token>`, no login). Deliberately small: only what the
 * customer needs to recognise the invoice.
 */
export const PublicPaySummarySchema = z.object({
  invoiceNumber: z.string(),
  clientName: z.string(),
  /** Outstanding balance right now (EUR, 2 decimals). */
  amount: moneyString,
  currency: z.string(),
  dueDate: z.string().nullable(),
  /** PAYABLE: can pay now. PAID: nothing outstanding. UNAVAILABLE: cancelled / not payable online. */
  state: z.enum(["PAYABLE", "PAID", "UNAVAILABLE"]),
});
export type PublicPaySummary = z.infer<typeof PublicPaySummarySchema>;
