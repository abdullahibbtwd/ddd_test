import { describe, expect, it } from "vitest";
import { ErrorCode, ErrorCodeSchema } from "./errors";
import { InvoiceListQuerySchema } from "./invoices";
import { VisitListQuerySchema } from "./visits";

describe("Task 24 schema additions", () => {
  it("registers new error codes in the enum", () => {
    for (const code of [
      ErrorCode.INVALID_VAT_RATE,
      ErrorCode.SITE_ALREADY_INVOICED_FOR_MONTH,
      ErrorCode.HANDOVER_ALREADY_REVERSED,
    ]) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it("InvoiceListQuerySchema accepts document type filter", () => {
    expect(InvoiceListQuerySchema.parse({ type: "CREDIT_NOTE" }).type).toBe(
      "CREDIT_NOTE",
    );
    expect(InvoiceListQuerySchema.safeParse({ type: "bogus" }).success).toBe(
      false,
    );
    expect(InvoiceListQuerySchema.parse({}).type).toBeUndefined();
  });

  it("VisitListQuerySchema accepts areaId and employeeId", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const q = VisitListQuerySchema.parse({ areaId: id, employeeId: id });
    expect(q.areaId).toBe(id);
    expect(q.employeeId).toBe(id);
    expect(VisitListQuerySchema.safeParse({ areaId: "x" }).success).toBe(false);
  });
});
