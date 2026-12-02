import { EmployeeRoleOnVisit } from "@ddcrm/shared";
import { describe, expect, it } from "vitest";
import { assistCandidates, buildVisitEmployees, leadCandidates } from "../visit-team";

const users = [
  { id: "f1", name: "Field 1", role: "FIELD" },
  { id: "f2", name: "Field 2", role: "FIELD" },
  { id: "o1", name: "Office 1", role: "OFFICE" },
  { id: "a1", name: "Admin 1", role: "ADMIN" },
  { id: "f3", name: "Inactive", role: "FIELD", isActive: false },
];

describe("visit team pickers (D18)", () => {
  it("LEAD options are FIELD users only", () => {
    expect(leadCandidates(users).map((o) => o.value)).toEqual(["f1", "f2"]);
  });

  it("keeps a legacy non-FIELD lead selectable on edit", () => {
    expect(leadCandidates(users, "o1").map((o) => o.value)).toEqual(["f1", "f2", "o1"]);
  });

  it("additional employees are FIELD + OFFICE and exclude the lead", () => {
    expect(assistCandidates(users, "f1").map((o) => o.value)).toEqual(["f2", "o1"]);
    expect(assistCandidates(users, null).map((o) => o.value)).toEqual(["f1", "f2", "o1"]);
  });

  it("builds exactly one LEAD plus ASSIST rows without duplicates", () => {
    expect(buildVisitEmployees("f1", ["o1", "f1", "o1"])).toEqual([
      { userId: "f1", role: EmployeeRoleOnVisit.LEAD },
      { userId: "o1", role: EmployeeRoleOnVisit.ASSIST },
    ]);
  });
});
