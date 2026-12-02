/**
 * Required client snapshot fields at invoice issue (D9).
 * vat_number is optional (individuals may not have one).
 */
export const ISSUE_REQUIRED_CLIENT_FIELDS = [
  "legal_name",
  "eik",
  "registered_address",
  "mol",
] as const;

export type IssueRequiredClientField =
  (typeof ISSUE_REQUIRED_CLIENT_FIELDS)[number];

export type ClientIssueSnapshot = {
  legalName?: string | null;
  eik?: string | null;
  registeredAddress?: string | null;
  /** MOL / legal representative. */
  legalRepresentative?: string | null;
  mol?: string | null;
  vatNumber?: string | null;
};

function isNonEmpty(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Validates that the client snapshot has the four required issue fields.
 * Returns `{ complete: true, missing: [] }` or lists the snake_case field
 * names that are missing (for CLIENT_ISSUE_DATA_INCOMPLETE details.missing).
 */
export function issueDataComplete(
  clientSnapshot: ClientIssueSnapshot,
): { complete: boolean; missing: IssueRequiredClientField[] } {
  const missing: IssueRequiredClientField[] = [];

  if (!isNonEmpty(clientSnapshot.legalName)) {
    missing.push("legal_name");
  }
  if (!isNonEmpty(clientSnapshot.eik)) {
    missing.push("eik");
  }
  if (!isNonEmpty(clientSnapshot.registeredAddress)) {
    missing.push("registered_address");
  }
  const mol =
    clientSnapshot.mol ?? clientSnapshot.legalRepresentative ?? null;
  if (!isNonEmpty(mol)) {
    missing.push("mol");
  }

  return { complete: missing.length === 0, missing };
}
