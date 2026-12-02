import { describe, expect, it } from "vitest";
import { issueDataComplete } from "./issue-data-complete";

describe("issueDataComplete", () => {
  const complete = {
    legalName: "ООД Пример",
    eik: "123456789",
    registeredAddress: "ул. Тест 1, София",
    legalRepresentative: "Иван Иванов",
    vatNumber: "BG123456789",
  };

  it("returns complete when all four required fields are present", () => {
    expect(issueDataComplete(complete)).toEqual({
      complete: true,
      missing: [],
    });
  });

  it("vat_number is optional", () => {
    expect(
      issueDataComplete({ ...complete, vatNumber: null }),
    ).toEqual({ complete: true, missing: [] });
    expect(
      issueDataComplete({ ...complete, vatNumber: undefined }),
    ).toEqual({ complete: true, missing: [] });
  });

  it("lists missing fields in snake_case", () => {
    const result = issueDataComplete({
      legalName: "",
      eik: "123",
      registeredAddress: "  ",
      legalRepresentative: null,
    });
    expect(result.complete).toBe(false);
    expect(result.missing).toEqual([
      "legal_name",
      "registered_address",
      "mol",
    ]);
  });

  it("accepts mol alias for legalRepresentative", () => {
    expect(
      issueDataComplete({
        legalName: "A",
        eik: "1",
        registeredAddress: "B",
        mol: "МОЛ",
      }),
    ).toEqual({ complete: true, missing: [] });
  });
});
