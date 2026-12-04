import { Role } from "@ddcrm/shared";
import { describe, expect, it } from "vitest";
import { helpPdfLinksForRole, helpSectionsForRole } from "../content";

describe("helpSectionsForRole", () => {
  it("FIELD sees intro + field only", () => {
    const sections = helpSectionsForRole(Role.FIELD);
    expect(sections.every((s) => s.group === "intro" || s.group === "field")).toBe(
      true,
    );
    expect(sections.some((s) => s.group === "admin")).toBe(false);
    expect(sections.some((s) => s.group === "office")).toBe(false);
    expect(sections.some((s) => s.id === "field-visits")).toBe(true);
  });

  it("OFFICE sees intro + office only", () => {
    const sections = helpSectionsForRole(Role.OFFICE);
    expect(sections.every((s) => s.group === "intro" || s.group === "office")).toBe(
      true,
    );
    expect(sections.some((s) => s.group === "admin")).toBe(false);
    expect(sections.some((s) => s.group === "field")).toBe(false);
  });

  it("ADMIN sees everything", () => {
    const sections = helpSectionsForRole(Role.ADMIN);
    expect(sections.some((s) => s.group === "admin")).toBe(true);
    expect(sections.some((s) => s.group === "office")).toBe(true);
    expect(sections.some((s) => s.group === "field")).toBe(true);
    expect(helpPdfLinksForRole(Role.ADMIN).fullHref).toContain("Full.pdf");
    expect(helpPdfLinksForRole(Role.FIELD).fullHref).toContain("Field.pdf");
  });
});
