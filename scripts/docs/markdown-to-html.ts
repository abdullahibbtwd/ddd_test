/**
 * Minimal Markdown → HTML for the user manual (Bulgarian docs).
 * Supports: ATX headings, paragraphs, bold/italic, links, images,
 * unordered/ordered lists, tables, hr, inline code, fenced code.
 */

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt, src) => {
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" />`;
  });
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, href) => {
    return `<a href="${escapeHtml(href)}">${label}</a>`;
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
  if (rows.length === 0) {
    return { html: "", next: start + 1 };
  }
  const [header, ...body] = rows;
  const thead = `<thead><tr>${header!.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${body
    .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody>`;
  return { html: `<table>${thead}${tbody}</table>`, next: i };
}

export type MdToHtmlOptions = {
  /** Rewrite relative image src (e.g. embed as data URI). */
  rewriteImageSrc?: (src: string) => string;
};

export function markdownToHtml(markdown: string, options: MdToHtmlOptions = {}): string {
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

    // Image-only line → figure block
    const imgOnly = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgOnly) {
      flushParagraph();
      let src = imgOnly[2]!;
      if (options.rewriteImageSrc) src = options.rewriteImageSrc(src);
      parts.push(
        `<figure class="shot"><img src="${escapeHtml(src)}" alt="${escapeHtml(imgOnly[1]!)}" /><figcaption>${inline(imgOnly[1]!)}</figcaption></figure>`,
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
