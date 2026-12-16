import { render } from "@react-email/render";
import { bgDate, greeting, money } from "./format";
import { Callout, DetailCard, MailLayout, P } from "./layout";

export type PaymentReminderEmailProps = {
  invoiceNumber: string;
  clientName?: string | null;
  /** Outstanding balance, "123.45". */
  outstanding: string;
  currency?: string;
  /** ISO date "YYYY-MM-DD" or null. */
  dueDate: string | null;
};

export function paymentReminderSubject(invoiceNumber: string): string {
  return `Напомняне за плащане — фактура ${invoiceNumber}`;
}

export function PaymentReminderEmail({
  invoiceNumber,
  clientName,
  outstanding,
  currency = "EUR",
  dueDate,
}: PaymentReminderEmailProps) {
  const rows: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: "Фактура №", value: invoiceNumber },
  ];
  if (dueDate) rows.push({ label: "Падеж", value: bgDate(dueDate) });
  rows.push({
    label: "Остава за плащане",
    value: money(outstanding, currency),
    strong: true,
  });

  return (
    <MailLayout
      icon="reminder"
      eyebrow={`Фактура № ${invoiceNumber}`}
      title="Нежно напомняне за плащане"
      preview={`Остава за плащане ${money(outstanding, currency)} по фактура ${invoiceNumber}`}
    >
      <P>{greeting(clientName)}</P>
      <P>
        Само искаме да ви напомним, че по фактура <strong>№ {invoiceNumber}</strong> има
        неплатена сума. Ако вече сте платили, моля, пренебрегнете това съобщение.
      </P>

      <DetailCard rows={rows} />

      <Callout tone="warn">Моля, извършете плащането в най-кратък срок.</Callout>

      <P muted center>
        Благодарим ви за разбирането!
      </P>
    </MailLayout>
  );
}

export async function renderPaymentReminderEmail(
  props: PaymentReminderEmailProps,
): Promise<{ subject: string; html: string; text: string }> {
  const element = <PaymentReminderEmail {...props} />;
  return {
    subject: paymentReminderSubject(props.invoiceNumber),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
