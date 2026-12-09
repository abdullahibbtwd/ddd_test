-- Task 31 (part 1): add CANCELLED to InvoiceStatus enum.
-- Must run in its own transaction before any constraint/trigger references 'CANCELLED'.

ALTER TYPE "InvoiceStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
