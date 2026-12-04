/**
 * Build Bulgarian user-manual PDFs via Gotenberg (Cyrillic fonts embedded).
 *
 *   pnpm docs:build
 *
 * Requires GOTENBERG_URL (default http://localhost:3001) and a running Gotenberg.
 * Outputs under docs/manual/ and copies into apps/web/public/manual/ for in-app download.
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { markdownToHtml } from "./markdown-to-html";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MANUAL_DIR = join(ROOT, "docs/manual");
const PUBLIC_DIR = join(ROOT, "apps/web/public/manual");
const FONTS_DIR = join(ROOT, "apps/api/src/pdf/fonts");

type Manifest = {
  title: string;
  intro: string[];
  admin: string[];
  office: string[];
  field: string[];
  cheatSheets: Record<string, string>;
  roleSections: Record<string, Array<"intro" | "admin" | "office" | "field">>;
  pdfs: Record<string, string>;
};

const CYRILLIC =
  "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116";
const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

const FACES = [
  { family: "Inter", weight: 400, file: "inter-cyrillic-400-normal.woff2", unicodeRange: CYRILLIC },
  { family: "Inter", weight: 400, file: "inter-latin-400-normal.woff2", unicodeRange: LATIN },
  { family: "Inter", weight: 600, file: "inter-cyrillic-600-normal.woff2", unicodeRange: CYRILLIC },
  { family: "Inter", weight: 600, file: "inter-latin-600-normal.woff2", unicodeRange: LATIN },
] as const;

function loadFontCss(): string {
  return FACES.map((face) => {
    const bytes = readFileSync(join(FONTS_DIR, face.file));
    const b64 = bytes.toString("base64");
    return `@font-face {
  font-family: '${face.family}';
  font-style: normal;
  font-weight: ${face.weight};
  font-display: swap;
  src: url(data:font/woff2;base64,${b64}) format('woff2');
  unicode-range: ${face.unicodeRange};
}`;
  }).join("\n\n");
}

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    default:
      return "application/octet-stream";
  }
}

function rewriteImageSrc(src: string): string {
  if (src.startsWith("data:") || src.startsWith("http://") || src.startsWith("https://")) {
    return src;
  }
  const abs = resolve(MANUAL_DIR, src);
  if (!existsSync(abs)) {
    console.warn(`  missing screenshot: ${src}`);
    return "data:image/svg+xml," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect fill="#f3f4f6" width="100%" height="100%"/><text x="50%" y="50%" text-anchor="middle" fill="#6b7280" font-family="sans-serif" font-size="16">Липсва екранна снимка</text></svg>`,
    );
  }
  const bytes = readFileSync(abs);
  const mime = mimeForExt(extname(abs));
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

function wrapDocument(title: string, bodyHtml: string, fontCss: string): string {
  return `<!doctype html>
<html lang="bg">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>
${fontCss}
:root { --ink:#111827; --muted:#6b7280; --border:#e5e7eb; --accent:#1f6f54; }
* { box-sizing: border-box; }
html, body {
  margin: 0; padding: 0; color: var(--ink);
  font-family: Inter, system-ui, sans-serif;
  font-size: 12.5px; line-height: 1.55;
}
h1 { font-size: 22px; font-weight: 600; margin: 0 0 0.6em; letter-spacing: -0.02em; page-break-before: always; }
h1:first-child { page-break-before: avoid; }
h2 { font-size: 16px; font-weight: 600; margin: 1.4em 0 0.5em; color: var(--accent); }
h3 { font-size: 13.5px; font-weight: 600; margin: 1.1em 0 0.4em; }
p { margin: 0 0 0.75em; }
ul, ol { margin: 0 0 0.85em; padding-left: 1.25em; }
li { margin: 0.2em 0; }
table { width: 100%; border-collapse: collapse; margin: 0.85em 0; font-size: 11.5px; }
th, td { border-bottom: 1px solid var(--border); padding: 0.45em 0.35em; text-align: left; vertical-align: top; }
th { color: var(--muted); font-weight: 600; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.03em; }
hr { border: 0; border-top: 1px solid var(--border); margin: 1.25em 0; }
code { font-family: ui-monospace, monospace; font-size: 0.92em; }
figure.shot { margin: 1em 0 1.25em; page-break-inside: avoid; }
figure.shot img {
  display: block; width: 100%; max-width: 100%;
  border: 1px solid var(--border); border-radius: 6px;
}
figcaption { color: var(--muted); font-size: 11px; margin-top: 0.35em; }
.cover { margin-bottom: 2em; }
.cover .muted { color: var(--muted); }
.section-break { page-break-before: always; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}

const FOOTER_HTML = `<html><head><style>
html,body{width:100%;margin:0;padding:0 12mm;font-family:Inter,sans-serif;font-size:10px;color:#6B7280}
</style></head><body><div style="text-align:right;padding-top:4mm">Страница <span class="pageNumber"></span> от <span class="totalPages"></span></div></body></html>`;

async function htmlToPdf(html: string, fontCss: string, gotenbergUrl: string): Promise<Buffer> {
  const form = new FormData();
  form.append("files", new Blob([html], { type: "text/html" }), "index.html");
  const footerWithFonts = FOOTER_HTML.replace("</head>", `<style>${fontCss}</style></head>`);
  form.append("files", new Blob([footerWithFonts], { type: "text/html" }), "footer.html");
  form.append("paperWidth", "8.27");
  form.append("paperHeight", "11.7");
  form.append("marginTop", "0.55");
  form.append("marginRight", "0.55");
  form.append("marginBottom", "0.85");
  form.append("marginLeft", "0.55");
  form.append("printBackground", "true");

  const url = new URL("/forms/chromium/convert/html", gotenbergUrl);
  const response = await fetch(url, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Gotenberg HTTP ${response.status}: ${detail.slice(0, 400)}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 5 || bytes.subarray(0, 4).toString("utf8") !== "%PDF") {
    throw new Error("Gotenberg returned a non-PDF payload");
  }
  return bytes;
}

function loadManifest(): Manifest {
  return JSON.parse(readFileSync(join(MANUAL_DIR, "manifest.json"), "utf8")) as Manifest;
}

function filesForSections(
  manifest: Manifest,
  sections: Array<"intro" | "admin" | "office" | "field">,
): string[] {
  const out: string[] = [];
  for (const key of sections) {
    out.push(...manifest[key]);
  }
  return out;
}

function renderMarkdownFiles(paths: string[], title: string, subtitle: string): string {
  const chunks: string[] = [
    `<div class="cover"><h1 style="page-break-before:avoid">${title}</h1><p class="muted">${subtitle}</p></div>`,
  ];
  for (const rel of paths) {
    const md = readFileSync(join(MANUAL_DIR, rel), "utf8");
    const html = markdownToHtml(md, { rewriteImageSrc });
    chunks.push(`<section>${html}</section>`);
  }
  return chunks.join("\n");
}

async function writePdf(
  fileName: string,
  html: string,
  fontCss: string,
  gotenbergUrl: string,
): Promise<void> {
  const doc = wrapDocument(fileName, html, fontCss);
  console.log(`→ ${fileName}`);
  const pdf = await htmlToPdf(doc, fontCss, gotenbergUrl);
  const dest = join(MANUAL_DIR, fileName);
  writeFileSync(dest, pdf);
  copyFileSync(dest, join(PUBLIC_DIR, fileName));
  console.log(`  ${pdf.length} bytes`);
}

function copyScreenshotsToPublic(): void {
  const srcDir = join(MANUAL_DIR, "screenshots");
  const destDir = join(PUBLIC_DIR, "screenshots");
  mkdirSync(destDir, { recursive: true });
  if (!existsSync(srcDir)) return;
  for (const name of readdirSync(srcDir)) {
    if (!/\.(png|jpe?g|webp|gif)$/i.test(name)) continue;
    copyFileSync(join(srcDir, name), join(destDir, name));
  }
}

async function main(): Promise<void> {
  const gotenbergUrl = process.env.GOTENBERG_URL ?? "http://localhost:3001";
  mkdirSync(PUBLIC_DIR, { recursive: true });
  mkdirSync(join(MANUAL_DIR, "screenshots"), { recursive: true });
  copyScreenshotsToPublic();

  const manifest = loadManifest();
  const fontCss = loadFontCss();
  const today = new Date().toISOString().slice(0, 10);

  // Full manual (all roles) — for office admin / manager
  await writePdf(
    manifest.pdfs.full!,
    renderMarkdownFiles(
      filesForSections(manifest, ["intro", "admin", "office", "field"]),
      manifest.title,
      `Пълен наръчник · всички роли · ${today}`,
    ),
    fontCss,
    gotenbergUrl,
  );

  for (const role of ["ADMIN", "OFFICE", "FIELD"] as const) {
    const sections = manifest.roleSections[role]!;
    const label =
      role === "ADMIN" ? "Администратор" : role === "OFFICE" ? "Офис" : "Терен";
    await writePdf(
      manifest.pdfs[role]!,
      renderMarkdownFiles(
        filesForSections(manifest, sections),
        `DD CRM — Наръчник (${label})`,
        `Роля: ${label} · ${today}`,
      ),
      fontCss,
      gotenbergUrl,
    );

    const cheatPath = manifest.cheatSheets[role]!;
    const cheatMd = readFileSync(join(MANUAL_DIR, cheatPath), "utf8");
    const cheatHtml = `<div class="cover"><h1 style="page-break-before:avoid">Бърз наръчник — ${label}</h1><p class="muted">${today}</p></div>${markdownToHtml(cheatMd, { rewriteImageSrc })}`;
    await writePdf(manifest.pdfs[`cheat${role}`]!, cheatHtml, fontCss, gotenbergUrl);
  }

  console.log("Done. PDFs written to docs/manual/ and apps/web/public/manual/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
