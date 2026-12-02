-- Task 25: extend EmailEventKind before the visit_id migration / runtime use.
-- PostgreSQL cannot use a newly added enum value in the same transaction, so
-- this file is its own migration and commits before 20261202120100.

ALTER TYPE "EmailEventKind" ADD VALUE IF NOT EXISTS 'SERVICE_REPORT';
