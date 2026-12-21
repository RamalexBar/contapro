import { describe, expect, it } from "vitest";
import { lastMonths, monthKey } from "./get-dashboard-metrics.use-case";

describe("meses de los indicadores del Inicio", () => {
  it("usa la hora de Colombia: el 1 de julio a las 2am UTC todavia es junio", () => {
    expect(monthKey(new Date("2026-07-01T02:00:00Z"))).toBe("2026-06");
    expect(monthKey(new Date("2026-07-01T06:00:00Z"))).toBe("2026-07");
  });

  it("devuelve los ultimos 6 meses cruzando el cambio de ano, desde las 00:00 de Colombia", () => {
    const { keys, from } = lastMonths(new Date("2027-02-10T15:00:00Z"), 6);
    expect(keys).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(from.toISOString()).toBe("2026-09-01T05:00:00.000Z");
  });
});
