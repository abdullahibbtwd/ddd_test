import { EmployeeRoleOnVisit, Role } from "@ddcrm/shared";

/**
 * Visit team pickers (D18).
 *
 * - LEAD ("Водещ") can only be a FIELD user.
 * - Additional employees ("Допълнителни служители", ASSIST) may be FIELD or OFFICE.
 * The visit model is unchanged: still exactly one LEAD + any number of ASSIST rows.
 */
export type TeamUser = { id: string; name: string; role: string; isActive?: boolean };

export type TeamOption = { value: string; label: string };

export function leadCandidates(users: readonly TeamUser[], legacyLeadId?: string | null): TeamOption[] {
  return users
    .filter(
      (u) =>
        (u.role === Role.FIELD && u.isActive !== false) ||
        // A pre-D18 visit may already have a non-FIELD lead; keep it selectable so editing
        // notes does not silently drop the existing lead.
        (legacyLeadId != null && u.id === legacyLeadId),
    )
    .map((u) => ({ value: u.id, label: u.name }));
}

export function assistCandidates(
  users: readonly TeamUser[],
  leadId: string | null,
): TeamOption[] {
  return users
    .filter(
      (u) =>
        (u.role === Role.FIELD || u.role === Role.OFFICE) &&
        u.isActive !== false &&
        u.id !== leadId,
    )
    .map((u) => ({ value: u.id, label: u.name }));
}

export function buildVisitEmployees(leadId: string, assistIds: readonly string[]) {
  const seen = new Set<string>([leadId]);
  const assists = assistIds.filter((id) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return [
    { userId: leadId, role: EmployeeRoleOnVisit.LEAD },
    ...assists.map((userId) => ({ userId, role: EmployeeRoleOnVisit.ASSIST })),
  ];
}
