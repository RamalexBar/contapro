import { describe, expect, it } from "vitest";
import { accountingDay } from "@erp/shared-utils";

describe("accountingDay — dia contable de un comprobante", () => {
  it("keeps a typed date (UTC midnight) on that same day, at noon UTC", () => {
    expect(accountingDay(new Date("2026-12-18")).toISOString()).toBe("2026-12-18T12:00:00.000Z");
  });

  it("puts something done at 10:40 p.m. in Colombia on that Colombian day, not the next", () => {
    // 21 de diciembre 22:40 en Colombia = 22 de diciembre 03:40 UTC.
    expect(accountingDay(new Date("2026-12-22T03:40:00.000Z")).toISOString()).toBe("2026-12-21T12:00:00.000Z");
  });

  it("leaves a morning instant and a Siigo import (already noon) on the same day", () => {
    expect(accountingDay(new Date("2026-12-21T14:05:00.000Z")).toISOString()).toBe("2026-12-21T12:00:00.000Z");
    expect(accountingDay(new Date("2026-01-24T12:00:00.000Z")).toISOString()).toBe("2026-01-24T12:00:00.000Z");
  });
});
