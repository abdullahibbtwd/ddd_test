import { Role } from "@ddcrm/shared";
import introMd from "@manual/00-intro.md?raw";
import adminCompanyMd from "@manual/admin/01-company-settings.md?raw";
import adminUsersMd from "@manual/admin/02-users.md?raw";
import adminAreasMd from "@manual/admin/03-areas.md?raw";
import adminReviewMd from "@manual/admin/04-review-queue.md?raw";
import officeClientsMd from "@manual/office/01-clients.md?raw";
import officeSitesMd from "@manual/office/02-sites.md?raw";
import officeSubsMd from "@manual/office/03-subscriptions.md?raw";
import officeInvoicesMd from "@manual/office/04-invoices.md?raw";
import officePaymentsMd from "@manual/office/05-payments.md?raw";
import officeReportsMd from "@manual/office/06-reports.md?raw";
import fieldMobileMd from "@manual/field/01-mobile-ui.md?raw";
import fieldVisitsMd from "@manual/field/02-visits.md?raw";
import fieldNeotMd from "@manual/field/03-neot-pot.md?raw";
import fieldInvoiceMd from "@manual/field/04-field-invoices.md?raw";

export type HelpSectionId =
  | "intro"
  | "admin-company"
  | "admin-users"
  | "admin-areas"
  | "admin-review"
  | "office-clients"
  | "office-sites"
  | "office-subscriptions"
  | "office-invoices"
  | "office-payments"
  | "office-reports"
  | "field-mobile"
  | "field-visits"
  | "field-neot"
  | "field-invoices";

export type HelpSection = {
  id: HelpSectionId;
  /** Test id / marker for role-gated content assertions. */
  group: "intro" | "admin" | "office" | "field";
  markdown: string;
};

const ALL_SECTIONS: HelpSection[] = [
  { id: "intro", group: "intro", markdown: introMd },
  { id: "admin-company", group: "admin", markdown: adminCompanyMd },
  { id: "admin-users", group: "admin", markdown: adminUsersMd },
  { id: "admin-areas", group: "admin", markdown: adminAreasMd },
  { id: "admin-review", group: "admin", markdown: adminReviewMd },
  { id: "office-clients", group: "office", markdown: officeClientsMd },
  { id: "office-sites", group: "office", markdown: officeSitesMd },
  { id: "office-subscriptions", group: "office", markdown: officeSubsMd },
  { id: "office-invoices", group: "office", markdown: officeInvoicesMd },
  { id: "office-payments", group: "office", markdown: officePaymentsMd },
  { id: "office-reports", group: "office", markdown: officeReportsMd },
  { id: "field-mobile", group: "field", markdown: fieldMobileMd },
  { id: "field-visits", group: "field", markdown: fieldVisitsMd },
  { id: "field-neot", group: "field", markdown: fieldNeotMd },
  { id: "field-invoices", group: "field", markdown: fieldInvoiceMd },
];

const ROLE_GROUPS: Record<string, Array<HelpSection["group"]>> = {
  [Role.ADMIN]: ["intro", "admin", "office", "field"],
  [Role.OFFICE]: ["intro", "office"],
  [Role.FIELD]: ["intro", "field"],
};

export function helpSectionsForRole(role: string): HelpSection[] {
  const groups = ROLE_GROUPS[role] ?? ["intro"];
  return ALL_SECTIONS.filter((s) => groups.includes(s.group));
}

/** PDF paths under /manual/ (copied by `pnpm docs:build`). */
export function helpPdfLinksForRole(role: string): {
  fullHref: string;
  cheatHref: string;
} {
  if (role === Role.ADMIN) {
    return {
      fullHref: "/manual/DDD-CRM-Manual-Full.pdf",
      cheatHref: "/manual/DDD-CRM-CheatSheet-Admin.pdf",
    };
  }
  if (role === Role.OFFICE) {
    return {
      fullHref: "/manual/DDD-CRM-Manual-Office.pdf",
      cheatHref: "/manual/DDD-CRM-CheatSheet-Office.pdf",
    };
  }
  return {
    fullHref: "/manual/DDD-CRM-Manual-Field.pdf",
    cheatHref: "/manual/DDD-CRM-CheatSheet-Field.pdf",
  };
}
