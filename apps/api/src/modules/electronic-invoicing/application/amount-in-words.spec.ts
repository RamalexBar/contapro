import { describe, expect, it } from "vitest";
import { amountInWords, integerInWords } from "./amount-in-words";

describe("amountInWords", () => {
  it("writes the FE564 total like Siigo", () => {
    expect(amountInWords(132_000_030.9)).toBe("Ciento treinta y dos millones treinta pesos m/cte con noventa centavos");
  });

  it("writes the FE559 total", () => {
    expect(amountInWords(26_215_346.76)).toBe(
      "Veintiséis millones doscientos quince mil trescientos cuarenta y seis pesos m/cte con setenta y seis centavos"
    );
  });

  it("uses «de pesos» after exact millions and handles singulars", () => {
    expect(amountInWords(1_000_000)).toBe("Un millón de pesos m/cte");
    expect(amountInWords(1)).toBe("Un peso m/cte");
    expect(amountInWords(0.01)).toBe("Cero pesos m/cte con un centavo");
  });

  it("covers the tricky numbers", () => {
    expect(integerInWords(100)).toBe("cien");
    expect(integerInWords(101)).toBe("ciento un");
    expect(integerInWords(1_000)).toBe("mil");
    expect(integerInWords(21_000)).toBe("veintiún mil");
    expect(integerInWords(500_000)).toBe("quinientos mil");
    expect(integerInWords(16)).toBe("dieciséis");
    expect(integerInWords(2_001_015)).toBe("dos millones mil quince");
  });
});
