import { NotificationKind } from "@ddcrm/shared";
import { describe, expect, it } from "vitest";
import { inlineMailIcons } from "../src/mail/templates/icon-cid";
import { renderInvoiceEmail } from "../src/mail/templates/invoice-email";
import { renderNotificationEmail } from "../src/mail/templates/notification";
import { renderPaymentReceivedEmail } from "../src/mail/templates/payment-received";
import { renderPaymentReminderEmail } from "../src/mail/templates/payment-reminder";
import { renderServiceReportEmail } from "../src/mail/templates/service-report";
import { renderSmokeEmail } from "../src/mail/templates/smoke";

const EMOJI = /\p{Extended_Pictographic}/u;
const PNG_MAGIC = "89504e470d0a1a0a";

async function allEmails() {
  return {
    invoice: await renderInvoiceEmail({
      invoiceNumber: "0000000001",
      clientName: "Клиент ООД",
      amountDue: "120.00",
      currency: "EUR",
      dueDate: "2026-12-31",
      payUrl: "https://crm.example.test/pay/x",
    }),
    received: await renderPaymentReceivedEmail({
      invoiceNumber: "0000000001",
      amountPaid: "120.00",
      paidOn: "2026-12-16",
      reference: "TRN-1",
      outstanding: "0.00",
    }),
    reminder: await renderPaymentReminderEmail({
      invoiceNumber: "0000000001",
      outstanding: "120.00",
      dueDate: "2026-12-01",
    }),
    report: await renderServiceReportEmail({ filename: "doklad.pdf" }),
    certificate: await renderNotificationEmail({
      kind: NotificationKind.CERTIFICATE_EXPIRING,
      bodyI18nKey: "x",
      params: { siteName: "Обект", expiresAt: "2027-01-20" },
    }),
    overdue: await renderNotificationEmail({
      kind: NotificationKind.INVOICE_OVERDUE,
      bodyI18nKey: "x",
      params: { invoiceNumber: "1", dueDate: "2026-12-01" },
    }),
    smoke: await renderSmokeEmail(),
  };
}

describe("e-mail icons", () => {
  it("no e-mail contains an emoji; every one embeds an icon as a PNG attachment", async () => {
    for (const [name, mail] of Object.entries(await allEmails())) {
      expect(EMOJI.test(mail.html), `${name} html has an emoji`).toBe(false);
      expect(EMOJI.test(mail.text), `${name} text has an emoji`).toBe(false);
      const icons = inlineMailIcons(mail.html);
      expect(icons, `${name} icons`).toHaveLength(1);
      const icon = icons[0]!;
      expect(icon.contentType).toBe("image/png");
      expect(icon.content.subarray(0, 8).toString("hex")).toBe(PNG_MAGIC);
      expect(mail.html).toContain(`cid:${icon.cid}`);
    }
  });

  it("ignores unknown cids and html without icons", () => {
    expect(inlineMailIcons("<p>hi</p>")).toEqual([]);
    expect(inlineMailIcons('<img src="cid:mail-icon-nope">')).toEqual([]);
  });
});
