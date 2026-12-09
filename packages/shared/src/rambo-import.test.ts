import { describe, expect, it } from "vitest";
import {
  cleanClientName,
  clientDedupeKey,
  deriveVatFromRawEik,
  extractPhoneFromNotes,
  mapSectorToSiteType,
  normalizeImportEik,
  resolveImportPhone,
  splitAreas,
} from "./rambo-import";

describe("normalizeImportEik", () => {
  it("strips BG prefix and non-digits", () => {
    expect(normalizeImportEik("BG206543446")).toBe("206543446");
    expect(normalizeImportEik(" 206 543 446 ")).toBe("206543446");
  });

  it("returns null for empty", () => {
    expect(normalizeImportEik("")).toBeNull();
    expect(normalizeImportEik(null)).toBeNull();
  });
});

describe("deriveVatFromRawEik", () => {
  it("keeps valid BG VAT", () => {
    expect(deriveVatFromRawEik("BG206543446")).toBe("BG206543446");
  });

  it("returns null when no BG prefix", () => {
    expect(deriveVatFromRawEik("206543446")).toBeNull();
  });
});

describe("extractPhoneFromNotes", () => {
  it("extracts a Bulgarian mobile from free text", () => {
    expect(extractPhoneFromNotes("Обади се на 0888 123 456 след 17ч")).toBe(
      "+359888123456",
    );
  });

  it("extracts +359 form", () => {
    expect(extractPhoneFromNotes("тел. +359888123456")).toBe("+359888123456");
  });

  it("returns null when no phone present", () => {
    expect(extractPhoneFromNotes("Минава се два пъти в месеца")).toBeNull();
  });
});

describe("resolveImportPhone", () => {
  it("prefers the phone column", () => {
    expect(resolveImportPhone("0888123456", "note with 0899111222")).toEqual({
      phone: "+359888123456",
      extractedFromNotes: false,
    });
  });

  it("falls back to notes when phone column empty", () => {
    expect(resolveImportPhone(null, "тел 0888123456")).toEqual({
      phone: "+359888123456",
      extractedFromNotes: true,
    });
  });
});

describe("splitAreas", () => {
  it("keeps a single area", () => {
    expect(splitAreas("Лозенец")).toEqual({
      primary: "Лозенец",
      extra: [],
      note: null,
    });
  });

  it("assigns the first area and notes the rest", () => {
    expect(splitAreas("Овча купел;Лозенец")).toEqual({
      primary: "Овча купел",
      extra: ["Лозенец"],
      note: "Допълнителни райони от импорт: Лозенец",
    });
  });

  it("trims whitespace around semicolon parts", () => {
    const result = splitAreas("Бухово; Ботунец ; София левски");
    expect(result.primary).toBe("Бухово");
    expect(result.extra).toEqual(["Ботунец", "София левски"]);
  });
});

describe("mapSectorToSiteType", () => {
  it("maps known Bulgarian sectors", () => {
    expect(mapSectorToSiteType("Дюнер").siteTypeName).toBe("Ресторант");
    expect(mapSectorToSiteType("Ресторант").siteTypeName).toBe("Ресторант");
    expect(mapSectorToSiteType("Магазин").siteTypeName).toBe("Магазин");
    expect(mapSectorToSiteType("Склад").siteTypeName).toBe("Склад");
  });

  it("uses the first sector when multiple are listed", () => {
    expect(mapSectorToSiteType("Ресторант , Хотел").siteTypeName).toBe("Ресторант");
  });

  it("falls back to Друго for unknown sectors", () => {
    const result = mapSectorToSiteType("Каравана");
    expect(result.siteTypeName).toBe("Друго");
    // Каравана is aliased to Друго explicitly — not unmapped
    expect(result.unmapped).toBe(false);
  });

  it("marks truly unknown sectors as unmapped", () => {
    const result = mapSectorToSiteType("Космическа станция");
    expect(result.siteTypeName).toBe("Друго");
    expect(result.unmapped).toBe(true);
  });
});

describe("clientDedupeKey", () => {
  it("prefers EIK", () => {
    expect(clientDedupeKey("123456789", "Foo")).toBe("eik:123456789");
  });

  it("falls back to normalized name", () => {
    expect(clientDedupeKey(null, "Адолин ЕООД")).toBe(
      clientDedupeKey(null, "адолин оод"),
    );
  });
});

describe("cleanClientName (N2)", () => {
  it("strips parenthesized site counters and trailing punctuation", () => {
    expect(cleanClientName("ДГ 146 Звездица. (2)")).toBe("ДГ 146 Звездица");
    expect(cleanClientName("Кафе клуб Нели. (19)")).toBe("Кафе клуб Нели");
    expect(cleanClientName("Домко ООД (34)")).toBe("Домко ООД");
    expect(cleanClientName("Фирма. (18)")).toBe("Фирма");
  });

  it("strips trailing standalone numbers and dash-year suffixes", () => {
    expect(cleanClientName("Ресторант Роза 11")).toBe("Ресторант Роза");
    expect(cleanClientName("АБВ Кетъринг - 2022")).toBe("АБВ Кетъринг");
    expect(cleanClientName("Магазин Надежда - 5")).toBe("Магазин Надежда");
    expect(cleanClientName("ЕТ Персим - 62 Анатоли Младенов. (5)")).toBe(
      "ЕТ Персим - 62 Анатоли Младенов",
    );
  });

  it("preserves clean names and numbers in the middle or start of names", () => {
    expect(cleanClientName("101 училище. (21)")).toBe("101 училище");
    expect(cleanClientName("Фирма 2000 ЕООД")).toBe("Фирма 2000 ЕООД");
    expect(cleanClientName("123")).toBe("123");
  });
});
