import { describe, expect, it } from "vitest";
import { defineAbilityFor, fieldMayIssueVisitInvoice } from "./ability";
import { EmployeeRoleOnVisit } from "./employee-role-on-visit";
import { Role } from "./role";
import {
  IssueVisitInvoiceBodySchema,
  ServiceReportEmailBodySchema,
} from "./visits";

describe("Task 25 schemas", () => {
  it("IssueVisitInvoiceBodySchema accepts empty body only", () => {
    expect(IssueVisitInvoiceBodySchema.parse({})).toEqual({});
    expect(() => IssueVisitInvoiceBodySchema.parse({ clientId: "x" })).toThrow();
  });

  it("ServiceReportEmailBodySchema accepts optional to", () => {
    expect(ServiceReportEmailBodySchema.parse({})).toEqual({});
    expect(ServiceReportEmailBodySchema.parse({ to: "a@b.com" })).toEqual({
      to: "a@b.com",
    });
    expect(() => ServiceReportEmailBodySchema.parse({ to: "not-an-email" })).toThrow();
  });
});

describe("Task 25 ability matrix", () => {
  it("FIELD can issueForOwnVisit but not issue; can email ServiceReport", () => {
    const ability = defineAbilityFor({
      id: "field-1",
      role: Role.FIELD,
      areaIds: ["a"],
    });
    expect(ability.can("issueForOwnVisit", "Invoice")).toBe(true);
    expect(ability.can("issue", "Invoice")).toBe(false);
    expect(ability.can("create", "Invoice")).toBe(false);
    expect(ability.can("read", "Invoice")).toBe(false);
    expect(ability.can("email", "ServiceReport")).toBe(true);
  });

  it("FIELD issueForOwnVisit eligibility: created_by OR LEAD", () => {
    const fieldId = "field-1";
    const officeId = "office-1";
    // Recorded by FIELD.
    expect(
      fieldMayIssueVisitInvoice({
        actorId: fieldId,
        createdById: fieldId,
        employees: [{ userId: fieldId, roleOnVisit: EmployeeRoleOnVisit.LEAD }],
      }),
    ).toBe(true);
    // Office-created, FIELD is LEAD (office pre-create case).
    expect(
      fieldMayIssueVisitInvoice({
        actorId: fieldId,
        createdById: officeId,
        employees: [{ userId: fieldId, roleOnVisit: EmployeeRoleOnVisit.LEAD }],
      }),
    ).toBe(true);
    // Office-created, FIELD is only ASSIST — not eligible.
    expect(
      fieldMayIssueVisitInvoice({
        actorId: fieldId,
        createdById: officeId,
        employees: [
          { userId: officeId, roleOnVisit: EmployeeRoleOnVisit.LEAD },
          { userId: fieldId, roleOnVisit: EmployeeRoleOnVisit.ASSIST },
        ],
      }),
    ).toBe(false);
    // Unrelated visit.
    expect(
      fieldMayIssueVisitInvoice({
        actorId: fieldId,
        createdById: officeId,
        employees: [{ userId: officeId, roleOnVisit: EmployeeRoleOnVisit.LEAD }],
      }),
    ).toBe(false);
  });

  it("ADMIN and OFFICE can issue, issueForOwnVisit, and email ServiceReport", () => {
    for (const role of [Role.ADMIN, Role.OFFICE] as const) {
      const ability = defineAbilityFor({ id: "u", role });
      expect(ability.can("issue", "Invoice")).toBe(true);
      expect(ability.can("issueForOwnVisit", "Invoice")).toBe(true);
      expect(ability.can("email", "ServiceReport")).toBe(true);
    }
  });
});
