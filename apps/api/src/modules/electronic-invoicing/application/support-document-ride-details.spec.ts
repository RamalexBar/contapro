import { describe, expect, it } from "vitest";
import { supportDocumentDetailsFromRequest } from "./ride-data-mapper";

// Mismos datos del DS18 que TecniNacional emitio por Siigo (fletes 2 x 120.000 con ReteFuente 1 %).
const request = JSON.stringify({
  observation: "Soporte del proveedor",
  provider: { address: "CR 17 # 8 - 50 BRR VILLA FANNY", municipalityCode: "66170", email: null, phone: null },
  lines: [{ description: "Transporte fletes y acarreos", quantity: 2, unitPrice: 120000, taxPercent: 0, withholdings: [{ type: "RETEFUENTE", ratePercent: 1 }] }],
  withholdings: [],
  total: 240000,
  creditAmount: 0,
  operationDate: "2026-10-31T00:00:00.000Z",
});

describe("supportDocumentDetailsFromRequest (PDF del documento soporte, como Siigo)", () => {
  it("shows lines, per-line withholding, net payable, payment and provider address", () => {
    const d = supportDocumentDetailsFromRequest(request);
    expect(d.lines).toHaveLength(1);
    expect(d.lines![0]).toMatchObject({ quantity: "2", unitPrice: "120000.00", total: "240000.00" });
    expect(d.lines![0].description).toContain("ReteFuente 1 %");
    expect(d.total).toBe("240000.00");
    expect(d.withholdings).toEqual([{ label: "ReteFuente 1 %", amount: "2400.00" }]);
    expect(d.netPayable).toBe("237600.00");
    expect(d.paymentLabel).toBe("Efectivo $ 237.600,00");
    expect(d.extraDateRows?.[0]).toEqual(["Vencimiento", "--"]);
    expect(d.extraDateRows?.[1]?.[1]).toContain("31/10/2026");
    expect(d.counterpartyDetails).toMatchObject({ address: "CR 17 # 8 - 50 BRR VILLA FANNY", city: "Dosquebradas - Risaralda" });
  });

  it("credit purchase shows the due date; no request keeps the old totals-only PDF", () => {
    const credit = supportDocumentDetailsFromRequest(JSON.stringify({ ...JSON.parse(request), creditAmount: 240000, dueDate: "2026-11-30T00:00:00.000Z" }));
    expect(credit.paymentLabel).toBe("Crédito $ 237.600,00");
    expect(credit.extraDateRows?.[0]).toEqual(["Vencimiento", "30/11/2026"]);
    expect(supportDocumentDetailsFromRequest(null)).toEqual({});
  });
});
