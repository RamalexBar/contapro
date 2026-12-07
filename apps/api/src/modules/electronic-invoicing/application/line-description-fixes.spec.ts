import { describe, expect, it } from "vitest";
import { applyLineDescriptionFixes } from "./line-description-fixes";

describe("applyLineDescriptionFixes", () => {
  const long = "x".repeat(300);

  it("replaces the description by its original text, regardless of position", () => {
    const lines = [{ description: "Tornillos", total: "1" }, { description: long, total: "2" }];
    const fixed = applyLineDescriptionFixes(lines, [{ from: long, to: "Estructura de cubierta Torre 1 (kg)" }]);
    expect(fixed.map((l) => l.description)).toEqual(["Tornillos", "Estructura de cubierta Torre 1 (kg)"]);
    expect(fixed[1].total).toBe("2");
  });

  it("refuses to send a description over 250 characters", () => {
    expect(() => applyLineDescriptionFixes([{ description: long }])).toThrow(/300 caracteres/);
  });

  it("accepts exactly 250 characters", () => {
    expect(applyLineDescriptionFixes([{ description: "y".repeat(250) }])).toHaveLength(1);
  });
});
