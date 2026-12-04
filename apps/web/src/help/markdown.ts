/** Minimal Markdown → HTML for in-app help (mirrors scripts/docs/markdown-to-html.ts). */

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function rewriteManualAsset(src: string): string {
  if (src.startsWith("data:") || src.startsWith("http://") || src.startsWith("https://") || src.startsWith("/")) {
    return src;
  }
  // Markdown refs like screenshots/foo.png → served from /manual/screenshots/
  const cleaned = src.replace(/^\.\//, "");
  return `/manual/${cleaned}`;
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => {
    const href = rewriteManualAsset(src);
    return `<img src="${escapeHtml(href)}" alt="${escapeHtml(alt)}" loading="lazy" />`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
    return `<a href="${escapeHtml(href)}" rel="noreferrer">${label}</a>`;
  });
  out = out.replace(/`([^`]+)`/g, (_m, code) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, (_m, bold) => `<strong>${bold}</strong>`);
  out = out.replace(/\*([^*]+)\*/g, (_m, em) => `<em>${em}</em>`);
  return out;
}

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:|-]+\|[\s:|-]+/.test(line.trim());
}

function parseTable(lines: string[], start: number): { html: string; next: number } {
  const rows: string[][] = [];
  let i = start;
  while (i < lines.length && lines[i]!.includes("|")) {
    const raw = lines[i]!.trim();
    if (isTableSeparator(raw)) {
      i += 1;
      continue;
    }
    const cells = raw
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());
    rows.push(cells);
    i += 1;
  }
  if (rows.length === 0) return { html: "", next: start + 1 };
  const [header, ...body] = rows;
  const thead = `<thead><tr>${header!.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${body
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody>`;
  return { html: `<table>${thead}${tbody}</table>`, next: i };
}

export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const parts: string[] = [];
  let i = 0;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    parts.push(`<p>${inline(paragraph.join(" "))}</p>`);
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === "") {
      flushParagraph();
      i += 1;
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      flushParagraph();
      parts.push("<hr />");
      i += 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      const level = heading[1]!.length;
      parts.push(`<h${level}>${inline(heading[2]!)}</h${level}>`);
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      flushParagraph();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        code.push(escapeHtml(lines[i]!));
        i += 1;
      }
      i += 1;
      parts.push(`<pre><code>${code.join("\n")}</code></pre>`);
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      flushParagraph();
      const table = parseTable(lines, i);
      parts.push(table.html);
      i = table.next;
      continue;
    }

    const ul = /^[-*]\s+(.+)$/.exec(trimmed);
    if (ul) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^[-*]\s+(.+)$/.exec(lines[i]!.trim());
        if (!m) break;
        items.push(`<li>${inline(m[1]!)}</li>`);
        i += 1;
      }
      parts.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    const ol = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (ol) {
      flushParagraph();
      const items: string[] = [];
      while (i < lines.length) {
        const m = /^\d+\.\s+(.+)$/.exec(lines[i]!.trim());
        if (!m) break;
        items.push(`<li>${inline(m[1]!)}</li>`);
        i += 1;
      }
      parts.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    const imgOnly = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgOnly) {
      flushParagraph();
      const src = rewriteManualAsset(imgOnly[2]!);
      parts.push(
        `<figure class="help-shot"><img src="${escapeHtml(src)}" alt="${escapeHtml(imgOnly[1]!)}" loading="lazy" /><figcaption>${inline(imgOnly[1]!)}</figcaption></figure>`,
      );
      i += 1;
      continue;
    }

    paragraph.push(trimmed);
    i += 1;
  }

  flushParagraph();
  return parts.join("\n");
}
