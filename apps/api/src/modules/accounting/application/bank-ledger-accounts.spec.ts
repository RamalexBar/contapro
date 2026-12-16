import { describe, expect, it } from "vitest";
import { nextBankSubaccountCode } from "./bank-ledger-accounts";

describe("nextBankSubaccountCode", () => {
  it("starts at 111005 and goes in steps of 5 like the PUC", () => {
    expect(nextBankSubaccountCode([])).toBe("111005");
    expect(nextBankSubaccountCode(["111005"])).toBe("111010");
    expect(nextBankSubaccountCode(["111005", "111010", "111020"])).toBe("111015");
  });

  it("falls back to any free two-digit code when all multiples of 5 are taken", () => {
    const fives = Array.from({ length: 19 }, (_, i) => `1110${String((i + 1) * 5).padStart(2, "0")}`);
    expect(nextBankSubaccountCode(fives)).toBe("111001");
  });
});
