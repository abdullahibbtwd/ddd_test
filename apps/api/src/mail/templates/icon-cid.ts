import { MAIL_ICONS, type MailIconName } from "./icons.generated";

const PREFIX = "mail-icon-";
const CID_PATTERN = /cid:(mail-icon-[a-z]+)/g;

/** Content-ID used in the HTML (`<img src="cid:mail-icon-receipt">`). */
export function mailIconCid(name: MailIconName): string {
  return `${PREFIX}${name}`;
}

export type InlineMailIcon = {
  filename: string;
  content: Buffer;
  cid: string;
  contentType: "image/png";
  contentDisposition: "inline";
};

/**
 * Icons referenced by `html` as inline (cid) attachments. Gmail/Outlook strip SVG,
 * icon fonts and data: URIs, so the PNGs travel inside the message itself.
 */
export function inlineMailIcons(html: string): InlineMailIcon[] {
  const cids = new Set<string>();
  for (const match of html.matchAll(CID_PATTERN)) cids.add(match[1]!);
  const out: InlineMailIcon[] = [];
  for (const cid of cids) {
    const name = cid.slice(PREFIX.length) as MailIconName;
    const base64 = MAIL_ICONS[name];
    if (!base64) continue;
    out.push({
      filename: `${cid}.png`,
      content: Buffer.from(base64, "base64"),
      cid,
      contentType: "image/png",
      contentDisposition: "inline",
    });
  }
  return out;
}
