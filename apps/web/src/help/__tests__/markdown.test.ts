import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../markdown";

describe("markdownToHtml", () => {
  it("renders headings, lists and images with /manual prefix", () => {
    const html = markdownToHtml(
      "# Заглавие\n\n- една\n- две\n\n![Екран](screenshots/demo.png)\n",
    );
    expect(html).toContain("<h1>Заглавие</h1>");
    expect(html).toContain("<li>една</li>");
    expect(html).toContain('src="/manual/screenshots/demo.png"');
    expect(html).toContain("Екран");
  });

  it("escapes raw HTML in markdown text", () => {
    const html = markdownToHtml("Текст <script>alert(1)</script>");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
