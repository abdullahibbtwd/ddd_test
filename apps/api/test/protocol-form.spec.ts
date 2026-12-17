import { describe, expect, it } from "vitest";
import {
  buildProtocolHtml,
  formatProtocolArea,
  formatProtocolDate,
  type ProtocolFormData,
  type ProtocolProductLine,
} from "../src/products/protocol-form";

function cell(html: string, id: string): string {
  const match = new RegExp(`data-cell="${id}"[^>]*>([\\s\\S]*?)</td>`).exec(html);
  return (match?.[1] ?? "")
    .replace(/<br>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function product(overrides: Partial<ProtocolProductLine> = {}): ProtocolProductLine {
  return {
    serviceType: "INSECT_CONTROL",
    name: "Адвион гел",
    activeSubstances: ["Индоксакарб"],
    formulation: "GEL",
    permitNumber: "1581-10/14.08.2023 г.",
    antidote: "Симптоматично",
    ventilationPeriod: "1 час",
    exposurePeriod: "По спецификация",
    recommendations: "Един път месечно обезпаразитяване",
    quantity: "5.000",
    unit: "G",
    ...overrides,
  };
}

function form(overrides: Partial<ProtocolFormData> = {}): ProtocolFormData {
  return {
    companyName: "ДДД – Рамбо Инсекта ЕООД",
    companyAddress: "Гара Бов, ул. Пансий, № 2",
    companyEik: "BG 200486636",
    companyPhone: "0885279700",
    companyEmail: "boiko@example.bg",
    clientName: "Клиент ООД",
    clientEik: "123456789",
    clientAddress: "София, ул. Витоша 1",
    clientPhone: "0888000000",
    siteName: "Склад 1",
    siteAddress: "София, ул. Витоша 1",
    siteArea: formatProtocolArea("120.50"),
    longTermContract: false,
    visitTreatmentType: "INSECT_CONTROL",
    visitDateLabel: formatProtocolDate("2026-12-17"),
    preparedBy: "К. Боговска",
    performedBy: "К. Боговска",
    products: [product()],
    ...overrides,
  };
}

const LABELS = [
  "Протокол за ДДД обработка",
  "Данни за извършителя на ДДД обработката",
  "Данни за заявителя на извършената ДДД обработка",
  "Данни за обекта, в който е извършена ДДД обработката",
  "Обработката е по:",
  "еднократна заявка",
  "дългосрочен договор",
  "Дезинсекция и дезакаризация",
  "Дератизация",
  "Дезинфекция",
  "хлебарки",
  "кърлежи",
  "сив плъх",
  "домашна мишка",
  "бактерицидно",
  "алгицидно",
  "други (опишете)",
  "Обработена площ (m²)",
  "Търговско наименование на биоцида",
  "Номер на разрешението за пускане на пазара на биоцида:",
  "Формулация на биоцида",
  "Наименование на активните вещества и концентрацията им в състава на биоцида:",
  "Време на въздействие на биоцида:",
  "Антидот:",
  "Обща площ (m²):",
  "*Прилага се картосхема на местоположението им в обекта.",
  "Протоколът е подготвен от:",
  "Обработката е извършена от:",
  "Подпис:",
  "Подпис на заявителя на обработката или на упълномощено от него лице: (име и фамилия)",
];

describe("DDD protocol form", () => {
  it("prints every section and label from the paper form", () => {
    const html = buildProtocolHtml(form());
    for (const label of LABELS) {
      expect(html).toContain(label);
    }
    expect(html).toContain("GSM: 0885279700");
    expect(html).toContain("e-mail: boiko@example.bg");
    expect(html).toContain("Клиент ООД");
    expect(html).toContain("Склад 1");
    expect(html).toContain("120,5");
    expect(html).toContain("17.12.2026");
    expect(html).not.toContain("<img");
    expect(html).toMatch(/data-check="one-off" class="box on"/);
    expect(html).toMatch(/data-check="contract" class="box"/);
    expect(html).not.toMatch(/data-check="contract" class="box on"/);
  });

  it("fills rows 6–9, 11, 12.1, 12.2 and 12.4 from the selected product", () => {
    const html = buildProtocolHtml(form());
    expect(cell(html, "6-insect")).toBe("Адвион гел");
    expect(cell(html, "7-insect")).toBe("1581-10/14.08.2023 г.");
    expect(cell(html, "8-insect")).toBe("Гел");
    expect(cell(html, "9-insect")).toBe("Индоксакарб");
    expect(cell(html, "11-insect")).toBe("5 г");
    expect(cell(html, "12.1-insect")).toBe("По спецификация");
    expect(cell(html, "12.2-insect")).toBe("1 час");
    expect(cell(html, "12.4-insect")).toBe("Симптоматично");
    expect(cell(html, "13-insect")).toBe("Един път месечно обезпаразитяване");
    expect(cell(html, "6-rodent")).toBe("");
    expect(cell(html, "6-disinfection")).toBe("");
    expect(cell(html, "3-insect")).toBe("");
    expect(cell(html, "10-insect")).toBe("");
    expect(cell(html, "14-insect")).toBe("");
  });

  it("keeps two service types in their own columns and leaves the third empty", () => {
    const html = buildProtocolHtml(
      form({
        longTermContract: true,
        products: [
          product(),
          product({
            serviceType: "RODENT_CONTROL",
            name: "Ратимор",
            formulation: "BAIT",
            activeSubstances: ["Бромадиолон"],
            permitNumber: "2000-1/01.01.2024 г.",
            exposurePeriod: "24 часа",
            antidote: "Витамин К1",
            quantity: "12",
            unit: "PIECE",
          }),
        ],
      }),
    );
    expect(cell(html, "6-insect")).toBe("Адвион гел");
    expect(cell(html, "6-rodent")).toBe("Ратимор");
    expect(cell(html, "8-rodent")).toBe("Примамка");
    expect(cell(html, "9-rodent")).toBe("Бромадиолон");
    expect(cell(html, "11-rodent")).toBe("12 бр.");
    expect(cell(html, "12.1-rodent")).toBe("24 часа");
    expect(cell(html, "12.4-rodent")).toBe("Витамин К1");
    expect(cell(html, "6-disinfection")).toBe("");
    expect(cell(html, "7-disinfection")).toBe("");
    expect(html).toMatch(/data-check="contract" class="box on"/);
    expect(html).toContain("Дезинфекция");
  });

  it("puts a product without its own column on the visit treatment type", () => {
    const html = buildProtocolHtml(
      form({
        visitTreatmentType: "DISINFECTION",
        products: [product({ serviceType: null, name: "Хлор" })],
      }),
    );
    expect(cell(html, "6-disinfection")).toBe("Хлор");
    expect(cell(html, "6-insect")).toBe("");
  });

  it("escapes values that could break the markup", () => {
    const html = buildProtocolHtml(form({ companyName: "Фирма <script>" }));
    expect(html).toContain("Фирма &lt;script&gt;");
    expect(html).not.toContain("<script>");
  });
});
