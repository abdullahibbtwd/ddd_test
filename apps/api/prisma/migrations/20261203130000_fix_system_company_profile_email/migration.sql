-- Zod `z.email()` rejects domains without a dot (e.g. `@local`).
-- The Task 22 bootstrap actor used `system-company-profile@local`, which made
-- GET /api/users return 500 ZodSerializationException once that row appeared
-- on the first page (fresh migrate + seed-e2e-users).
UPDATE "users"
SET "email" = 'system-company-profile@ddcrm.local'
WHERE "id" = '00000000-0000-7000-8000-0000000000c1'
  AND "email" = 'system-company-profile@local';
