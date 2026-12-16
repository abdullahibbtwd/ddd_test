import { render } from "@react-email/render";
import { bgDate, greeting, money } from "./format";
import { CtaButton, DetailCard, LinkFallback, MailLayout, P } from "./layout";

export type InvoiceEmailProps = {
  invoiceNumber: string;
  /** Client legal name for the greeting (optional). */
  clientName?: string | null;
  /** Outstanding balance, "123.45". Shown together with the pay button. */
  amountDue: string | null;
  currency: string;
  /** ISO date "YYYY-MM-DD" or null. */
  dueDate: string | null;
  /** Public pay page. Null = no pay button (nothing to pay / gateway off / opted out). */
  payUrl: string | null;
};

export function invoiceEmailSubject(invoiceNumber: string): string {
  return `Фактура ${invoiceNumber}`;
}

export function InvoiceEmail({
  invoiceNumber,
  clientName,
  amountDue,
  currency,
  dueDate,
  payUrl,
}: InvoiceEmailProps) {
  const rows: Array<{ label: string; value: string; strong?: boolean }> = [
    { label: "Фактура №", value: invoiceNumber },
  ];
  if (dueDate) rows.push({ label: "Падеж", value: bgDate(dueDate) });
  if (payUrl && amountDue) {
    rows.push({
      label: "Сума за плащане",
      value: money(amountDue, currency),
      strong: true,
    });
  }

  return (
    <MailLayout
      icon="receipt"
      eyebrow={`Фактура № ${invoiceNumber}`}
      title="Вашата фактура е готова"
      preview={`Фактура ${invoiceNumber}${payUrl ? " · плащане онлайн с карта" : ""}`}
    >
      <P>{greeting(clientName)}</P>
      <P>
        Прикачихме фактура <strong>№ {invoiceNumber}</strong> към това писмо в PDF формат.
        {payUrl ? " Можете да я платите лесно и сигурно онлайн с карта." : null}
      </P>

      {rows.length > 1 ? <DetailCard rows={rows} /> : null}

      {payUrl ? (
        <>
          <CtaButton href={payUrl}>Плати онлайн с карта</CtaButton>
          <LinkFallback href={payUrl} />
        </>
      ) : null}

      <P muted center>
        Благодарим ви, че работите с нас!
      </P>
    </MailLayout>
  );
}

export async function renderInvoiceEmail(
  props: InvoiceEmailProps,
): Promise<{ subject: string; html: string; text: string }> {
  const element = <InvoiceEmail {...props} />;
  return {
    subject: invoiceEmailSubject(props.invoiceNumber),
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
