/**
 * vat_basis is required (>= 3 chars) when vat_rate = 0 and must be NULL otherwise
 * (DB CHECK invoice_lines_vat_basis_chk). Normalise empty strings to null and
 * force null for non-zero VAT.
 */
export function normalizeVatBasis(line: {
  vatRate: string;
  vatBasis?: string | null;
}): string | null {
  if (Number(line.vatRate) !== 0) return null;
  const trimmed = line.vatBasis?.trim();
  return trimmed ? trimmed : null;
}
