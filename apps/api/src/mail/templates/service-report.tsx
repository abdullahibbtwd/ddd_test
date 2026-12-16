import { render } from "@react-email/render";
import { Callout, MailLayout, P } from "./layout";

export const SERVICE_REPORT_EMAIL_SUBJECT = "Сервизен доклад";

export function ServiceReportEmail({ filename }: { filename?: string }) {
  return (
    <MailLayout
      icon="report"
      title="Вашият сервизен доклад е готов"
      preview="Прилагаме сервизния доклад от посещението"
    >
      <P>Здравейте!</P>
      <P>
        Благодарим ви за доверието! Прикачихме сервизния доклад от последното посещение в
        PDF формат.
      </P>
      <Callout>
        {filename ? `Прикачен файл: ${filename}` : "Докладът е в прикачения PDF файл."}
      </Callout>
      <P muted center>
        Ако имате въпроси, просто ни пишете или се обадете.
      </P>
    </MailLayout>
  );
}

export async function renderServiceReportEmail(
  props: { filename?: string } = {},
): Promise<{ subject: string; html: string; text: string }> {
  const element = <ServiceReportEmail {...props} />;
  return {
    subject: SERVICE_REPORT_EMAIL_SUBJECT,
    html: await render(element),
    text: await render(element, { plainText: true }),
  };
}
