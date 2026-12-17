import { describe, expect, it } from "vitest";
import {
  clientRepresentativeBlock,
  decodeSignaturePng,
  signatureSignedOnLabel,
} from "../src/products/client-signature";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("client signature", () => {
  it("decodes a PNG data URL and rejects other payloads", () => {
    const png = decodeSignaturePng(PNG_1X1);
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(() => decodeSignaturePng("data:image/jpeg;base64,aaaa")).toThrow();
    expect(() => decodeSignaturePng("data:image/png;base64,aaaa")).toThrow();
  });

  it("prints a blank client line until a signature is stored", () => {
    const blank = clientRepresentativeBlock({
      pngDataUrl: null,
      signedName: null,
      signedOn: null,
    });
    expect(blank).toContain("Представител на клиента");
    expect(blank).not.toContain("<img");

    const signed = clientRepresentativeBlock({
      pngDataUrl: PNG_1X1,
      signedName: "Иван <Петров>",
      signedOn: "2026-12-17",
    });
    expect(signed).toContain(`src="${PNG_1X1}"`);
    expect(signed).toContain("Иван &lt;Петров&gt;");
    expect(signed).toContain("2026-12-17");
  });

  it("labels the signature date in Europe/Sofia", () => {
    expect(signatureSignedOnLabel(new Date("2026-12-17T22:30:00.000Z"))).toBe("2026-12-18");
  });
});
