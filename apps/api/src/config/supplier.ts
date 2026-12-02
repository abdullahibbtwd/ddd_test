/**
 * @deprecated Task 22: supplier (issuer) details now live in the singleton
 * `company_profile` table (Settings → Фирма, GET/PATCH /api/company-profile).
 * Nothing in the app imports this file any more; kept only as a reference to
 * the previous hardcoded placeholder values.
 */
export const SUPPLIER = {
  name: "ДД Пест Контрол ЕООД",
  eik: "000000000",
  vatNumber: "BG000000000",
  address: "гр. София, ул. Примерна 1",
  iban: "BG00XXXX00000000000000",
  bank: "Примерна банка АД",
  phone: "+359 2 000 0000",
  email: "office@example.bg",
} as const;

export type SupplierConfig = typeof SUPPLIER;
