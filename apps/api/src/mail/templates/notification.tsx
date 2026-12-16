import { render } from "@react-email/render";
import {
  NotificationKind,
  type NotificationBodyParams,
  type NotificationKind as NotificationKindType,
} from "@ddcrm/shared";
import type { MailIconName } from "./icons.generated";
import { Callout, MailLayout, P } from "./layout";

/**
 * Bulgarian copy for notification emails. The worker does not load i18next;
 * these sentences match apps/web/src/i18n/locales/bg/notifications.json.
 * No amounts, no personal names, no client legal names.
 */
export function notificationEmailCopy(input: {
  kind: NotificationKindType;
  bodyI18nKey: string;
  params: NotificationBodyParams;
}): { subject: string; body: string } {
  const site = String(input.params.siteName ?? "обект");
  const expires = String(input.params.expiresAt ?? "");
  const due = String(input.params.dueDate ?? "");
  const number = String(input.params.invoiceNumber ?? "");

  if (input.bodyI18nKey === "clientBody.AGREEMENT_EXPIRING") {
    return {
      subject: "Вашият договор изтича",
      body: `Вашият договор за ${site} изтича на ${expires}.`,
    };
  }

  switch (input.kind) {
    case NotificationKind.CERTIFICATE_EXPIRING:
      return {
        subject: "Здравен сертификат изтича",
        body: `Сертификат за обект ${site} изтича на ${expires}.`,
      };
    case NotificationKind.AGREEMENT_EXPIRING:
      return {
        subject: "Договор изтича",
        body: `Договорът за ${site} изтича на ${expires}.`,
      };
    case NotificationKind.FOOD_SCHEDULE_DUE:
      return {
        subject: "ХВП график е дължим",
        body: `Графикът за ${site} е дължим на ${due}.`,
      };
    case NotificationKind.INVOICE_OVERDUE:
      return {
        subject: "Просрочена фактура",
        body: `Фактура ${number} е с падеж ${due}.`,
      };
  }
}

const NOTIFICATION_ICONS: Record<NotificationKindType, MailIconName> = {
  [NotificationKind.CERTIFICATE_EXPIRING]: "certificate",
  [NotificationKind.AGREEMENT_EXPIRING]: "agreement",
  [NotificationKind.FOOD_SCHEDULE_DUE]: "food",
  [NotificationKind.INVOICE_OVERDUE]: "overdue",
};

export function NotificationEmail({
  subject,
  body,
  icon = "bell",
}: {
  subject: string;
  body: string;
  icon?: MailIconName;
}) {
  return (
    <MailLayout icon={icon} title={subject} preview={body}>
      <P>Здравейте!</P>
      <Callout tone="warn">{body}</Callout>
      <P muted center>
        Ако имате въпроси, свържете се с нас.
      </P>
    </MailLayout>
  );
}

export async function renderNotificationEmail(input: {
  kind: NotificationKindType;
  bodyI18nKey: string;
  params: NotificationBodyParams;
}): Promise<{ subject: string; html: string; text: string }> {
  const copy = notificationEmailCopy(input);
  const element = (
    <NotificationEmail
      subject={copy.subject}
      body={copy.body}
      icon={NOTIFICATION_ICONS[input.kind]}
    />
  );
  const html = await render(element);
  const text = await render(element, { plainText: true });
  return { subject: copy.subject, html, text };
}
