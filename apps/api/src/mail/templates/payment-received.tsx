import { render } from "@react-email/render";
import { bgDate, greeting, money } from "./format";
import { Callout, DetailCard, MailLayout, P } from "./layout";

export type PaymentReceivedEmailProps = {
  invoiceNumber: string;
  clientName?: string | null;
  /** Amount just paid, "120.00". */
  amountPaid: string;
  currency?: string;
  /** ISO date "YYYY-MM-DD" (Sofia time). */
  paidOn: string;
  /** Gateway transaction reference, shown so the client can quote it. */
  reference?: string | null;
  /** Balance left after this payment, "0.00" when the invoice is settled. */
  outstanding: string;
};

export function paymentReceivedSubject(invoiceNumber: string): string {
  return `Плащането е получено — фактура ${invoiceNumber}`;
}

export function PaymentReceivedEmail({
  invoiceNumber,
  clientName,
  amountPaid,
  currency = "EUR",
  paidOn,
  reference,
  outstanding,
}: PaymentReceivedEmailProps) {
  const settled = Number(outstanding) <= 0;
  const rows: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: "Фактура №", value: invoiceNumber },
    { label: "Дата на плащане", value: bgDate(paidOn) },
  ];
  if (reference) rows.push({ label: "Референция", value: reference });
  rows.push({ label: "Платена сума", value: money(amountPaid, currency), strong: true });

  return (
    <MailLayout
      icon="paid"
      eyebrow={`Фактура № ${invoiceNumber}`}
      title="Плащането е получено"
      preview={`Получихме ${money(amountPaid, currency)} по фактура ${invoiceNumber}. Благодарим ви!`}
    >
      <P>{greeting(clientName)}</P>
      <P>
        Успешно получихме плащането ви по фактура <strong>№ {invoiceNumber}</strong>.
        Благодарим ви!
      </P>

      <DetailCard rows={rows} />

      <Callout tone={settled ? "info" : "warn"}>
        {settled
          ? "Фактурата е платена изцяло. Не се дължи нищо повече."
          : `Остава за плащане: ${money(outstanding, currency)}.`}
      </Callout>

      <P muted center>
        Запазете това съобщение като потвърждение за плащането.
      </P>
    </MailLayout>
  );
}

export async function renderPaymentReceivedEmail(
  props: PaymentReceivedEmailProps,
): Promise<{ subject: string; html: string; text: string }> {
  const element = <PaymentReceivedEmail {...props} />;
  return {
    subject: paymentReceivedSubject(props.invoiceNumber),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
