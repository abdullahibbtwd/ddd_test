import type { CSSProperties, ReactNode } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { MailIconName } from "./icons.generated";
import { mailIconCid } from "./icon-cid";

/** Brand palette: mirrors the app (deep green accent, soft mint surfaces). */
export const mailColors = {
  ink: "#10231b",
  body: "#33433b",
  muted: "#6b7c73",
  border: "#dfe9e3",
  brand: "#14452f",
  brandSoft: "#e6f4ec",
  brandLine: "#2f8a63",
  page: "#eef4f0",
  card: "#ffffff",
  warnBg: "#fff6e5",
  warnInk: "#8a5a00",
  warnBorder: "#f6dfa8",
  infoBg: "#eaf1fe",
  infoInk: "#1d4ed8",
} as const;

const FONT =
  'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

export type MailLayoutProps = {
  /** Inbox preview line. */
  preview: string;
  /** Icon badge above the title (PNG embedded in the message, see icon-cid.ts). */
  icon: MailIconName;
  title: string;
  /** Small coloured line under the title (e.g. "Фактура № 0000000001"). */
  eyebrow?: string;
  children: ReactNode;
};

export function MailLayout({ preview, icon, title, eyebrow, children }: MailLayoutProps) {
  return (
    <Html lang="bg">
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
      </Head>
      <Preview>{preview}</Preview>
      <Body
        style={{
          backgroundColor: mailColors.page,
          margin: 0,
          padding: "28px 12px 36px",
          fontFamily: FONT,
          color: mailColors.body,
        }}
      >
        <Container style={{ maxWidth: "580px", margin: "0 auto" }}>
          {/* Brand pill */}
          <Section style={{ textAlign: "center", padding: "0 0 18px" }}>
            <Text
              style={{
                display: "inline-block",
                margin: 0,
                padding: "7px 16px",
                borderRadius: "999px",
                backgroundColor: mailColors.brand,
                color: "#ffffff",
                fontSize: "13px",
                fontWeight: 800,
                letterSpacing: "0.12em",
              }}
            >
              DD CRM
            </Text>
          </Section>

          {/* Card */}
          <Section
            style={{
              backgroundColor: mailColors.card,
              borderRadius: "22px",
              border: `1px solid ${mailColors.border}`,
              overflow: "hidden",
            }}
          >
            <Section style={{ height: "6px", backgroundColor: mailColors.brandLine }} />

            <Section style={{ padding: "30px 32px 8px", textAlign: "center" }}>
              <Img
                src={`cid:${mailIconCid(icon)}`}
                alt=""
                width={64}
                height={64}
                style={{ display: "block", margin: "0 auto 14px", borderRadius: "32px" }}
              />
              {eyebrow ? (
                <Text
                  style={{
                    margin: "0 0 6px",
                    fontSize: "12px",
                    fontWeight: 700,
                    letterSpacing: "0.08em",
                    textTransform: "uppercase",
                    color: mailColors.brandLine,
                  }}
                >
                  {eyebrow}
                </Text>
              ) : null}
              <Text
                style={{
                  margin: 0,
                  fontSize: "24px",
                  lineHeight: "1.25",
                  fontWeight: 800,
                  letterSpacing: "-0.01em",
                  color: mailColors.ink,
                }}
              >
                {title}
              </Text>
            </Section>

            <Section style={{ padding: "16px 32px 32px" }}>{children}</Section>
          </Section>

          {/* Footer */}
          <Section style={{ textAlign: "center", padding: "20px 12px 0" }}>
            <Text
              style={{
                margin: 0,
                fontSize: "12px",
                lineHeight: "1.6",
                color: mailColors.muted,
              }}
            >
              Изпратено от DD CRM.
              <br />
              Това съобщение е генерирано автоматично.
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

const paragraph: CSSProperties = {
  margin: "0 0 14px",
  fontSize: "15px",
  lineHeight: "1.65",
  color: mailColors.body,
};

export function P({
  children,
  muted,
  center,
}: {
  children: ReactNode;
  muted?: boolean;
  center?: boolean;
}) {
  return (
    <Text
      style={{
        ...paragraph,
        ...(muted ? { color: mailColors.muted, fontSize: "13px" } : null),
        ...(center ? { textAlign: "center" } : null),
      }}
    >
      {children}
    </Text>
  );
}

/** Soft rounded box listing label / value pairs. */
export function DetailCard({
  rows,
}: {
  rows: Array<{ label: string; value: string; strong?: boolean }>;
}) {
  return (
    <Section
      style={{
        margin: "6px 0 20px",
        padding: "6px 20px",
        backgroundColor: mailColors.brandSoft,
        borderRadius: "16px",
      }}
    >
      {rows.map((row, index) => (
        <table
          key={row.label}
          role="presentation"
          width="100%"
          cellPadding={0}
          cellSpacing={0}
          style={{
            borderTop: index === 0 ? "none" : "1px solid #cfe5d8",
          }}
        >
          <tbody>
            <tr>
              <td
                style={{ padding: "12px 0", fontSize: "14px", color: mailColors.muted }}
              >
                {row.label}
              </td>
              <td
                style={{
                  padding: "12px 0",
                  textAlign: "right",
                  fontSize: row.strong ? "20px" : "14px",
                  fontWeight: row.strong ? 800 : 600,
                  color: mailColors.ink,
                }}
              >
                {row.value}
              </td>
            </tr>
          </tbody>
        </table>
      ))}
    </Section>
  );
}

/** Highlighted message box (warning / info). */
export function Callout({
  tone = "info",
  children,
}: {
  tone?: "info" | "warn";
  children: ReactNode;
}) {
  const warn = tone === "warn";
  return (
    <Section
      style={{
        margin: "6px 0 18px",
        padding: "16px 18px",
        borderRadius: "14px",
        backgroundColor: warn ? mailColors.warnBg : mailColors.infoBg,
        border: `1px solid ${warn ? mailColors.warnBorder : "#cddcfb"}`,
      }}
    >
      <Text
        style={{
          margin: 0,
          fontSize: "15px",
          lineHeight: "1.6",
          fontWeight: 600,
          color: warn ? mailColors.warnInk : mailColors.infoInk,
        }}
      >
        {children}
      </Text>
    </Section>
  );
}

export function CtaButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Section style={{ textAlign: "center", margin: "4px 0 6px" }}>
      <Button
        href={href}
        style={{
          backgroundColor: mailColors.brand,
          color: "#ffffff",
          fontSize: "16px",
          fontWeight: 700,
          textDecoration: "none",
          padding: "14px 32px",
          borderRadius: "999px",
          display: "inline-block",
        }}
      >
        {children}
      </Button>
    </Section>
  );
}

/** "If the button doesn't work, copy this address" fallback. */
export function LinkFallback({ href }: { href: string }) {
  return (
    <Text
      style={{
        margin: "14px 0 0",
        fontSize: "12px",
        lineHeight: "1.6",
        color: mailColors.muted,
        textAlign: "center",
      }}
    >
      Ако бутонът не работи, копирайте този адрес в браузъра:
      <br />
      <Link href={href} style={{ color: mailColors.brandLine, wordBreak: "break-all" }}>
        {href}
      </Link>
    </Text>
  );
}

export function Divider() {
  return (
    <Section
      style={{ height: "1px", backgroundColor: mailColors.border, margin: "18px 0" }}
    />
  );
}
