import { describe, expect, it } from "vitest";
import { amountInWordsBg, cityFromAddress, integerInWordsBg } from "./bg-invoice";

describe("integerInWordsBg", () => {
  it("covers the invoice ranges we print", () => {
    expect(integerInWordsBg(0)).toBe("нула");
    expect(integerInWordsBg(1)).toBe("един");
    expect(integerInWordsBg(2)).toBe("два");
    expect(integerInWordsBg(11)).toBe("единадесет");
    expect(integerInWordsBg(21)).toBe("двадесет и един");
    expect(integerInWordsBg(100)).toBe("сто");
    expect(integerInWordsBg(101)).toBe("сто и един");
    expect(integerInWordsBg(111)).toBe("сто и единадесет");
    expect(integerInWordsBg(120)).toBe("сто и двадесет");
    expect(integerInWordsBg(121)).toBe("сто двадесет и един");
    expect(integerInWordsBg(1000)).toBe("хиляда");
    expect(integerInWordsBg(1001)).toBe("хиляда и един");
    expect(integerInWordsBg(1100)).toBe("хиляда и сто");
    expect(integerInWordsBg(1234)).toBe("хиляда двеста тридесет и четири");
    expect(integerInWordsBg(2000)).toBe("две хиляди");
    expect(integerInWordsBg(21000)).toBe("двадесет и една хиляди");
    expect(integerInWordsBg(1_000_000)).toBe("един милион");
    expect(integerInWordsBg(1_000_001)).toBe("един милион и един");
  });
});

describe("amountInWordsBg", () => {
  it("writes euros and cents for the VAT act «Словом» line", () => {
    expect(amountInWordsBg("120.00")).toBe("Сто и двадесет евро");
    expect(amountInWordsBg("123.45")).toBe(
      "Сто двадесет и три евро и четиридесет и пет цента",
    );
    expect(amountInWordsBg("1.00")).toBe("Един евро");
    expect(amountInWordsBg("1.01")).toBe("Един евро и един цент");
    expect(amountInWordsBg("0.50")).toBe("Нула евро и петдесет цента");
    expect(amountInWordsBg(50)).toBe("Петдесет евро");
  });
});

describe("cityFromAddress", () => {
  it("reads the city after гр.", () => {
    expect(cityFromAddress("гр. София 1784, бул. Цариградско шосе 125")).toBe("София");
    expect(cityFromAddress("гр. Пловдив, бул. Христо Ботев 55")).toBe("Пловдив");
    expect(cityFromAddress("град Варна, ул. Примерна 1")).toBe("Варна");
  });
});
