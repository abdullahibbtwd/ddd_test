import { render } from "@react-email/render";
import { Callout, MailLayout, P } from "./layout";

export type SmokeEmailProps = {
  recipientName?: string;
};

export function SmokeEmail({ recipientName = "колега" }: SmokeEmailProps) {
  return (
    <MailLayout
      icon="ok"
      title="Имейлите работят!"
      preview="Смоук тест на имейл от DD CRM"
    >
      <P>Здравейте, {recipientName}!</P>
      <P>
        Това е пробно съобщение от DD CRM. Текстът съдържа кирилица, за да проверим
        кодирането през SMTP и Mailpit: Ресторант „Златната ябълка“, протокол за
        дезинсекция и дератизация.
      </P>
      <Callout>Ако четете това в Mailpit, каналът за имейли работи коректно.</Callout>
    </MailLayout>
  );
}

export async function renderSmokeEmail(props: SmokeEmailProps = {}): Promise<{
  html: string;
  text: string;
}> {
  const element = <SmokeEmail {...props} />;
  const html = await render(element);
  const text = await render(element, { plainText: true });
  return { html, text };
}

export const SMOKE_EMAIL_SUBJECT = "DD CRM · Смоук тест на имейл";
