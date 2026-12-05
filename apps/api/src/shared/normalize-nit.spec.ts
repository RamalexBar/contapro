import { describe, expect, it } from "vitest";
import { normalizeNitForStorage } from "./normalize-nit";

describe("normalizeNitForStorage", () => {
  it("keeps only the digits of a NIT without check digit", () => {
    expect(normalizeNitForStorage("NIT", " 900.438.286 ")).toBe("900438286");
  });

  it("drops a correct check digit written after a dash", () => {
    expect(normalizeNitForStorage("NIT", "900.438.286-5")).toBe("900438286");
    expect(normalizeNitForStorage("NIT", "900438286 - 5")).toBe("900438286");
  });

  it("rejects a wrong check digit and says which one it should be", () => {
    expect(() => normalizeNitForStorage("NIT", "900438286-4")).toThrow(/debe ser 5/);
  });

  it("leaves other document types alone", () => {
    expect(normalizeNitForStorage("CC", " 10019278 ")).toBe("10019278");
  });

  it("treats a missing document type as NIT", () => {
    expect(normalizeNitForStorage(undefined, "900438286-5")).toBe("900438286");
  });
});
