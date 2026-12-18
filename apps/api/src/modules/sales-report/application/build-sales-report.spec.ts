import { describe, expect, it } from "vitest";
import type { SalesLine } from "../domain/sales-report.reader";
import { buildSalesReport } from "./build-sales-report";

function line(o: Partial<SalesLine>): SalesLine {
  return {
    date: "2026-11-05",
    source: "FE",
    documentId: "inv-1",
    customerId: "c1",
    customerName: "Fortal SAS",
    customerDocument: "900111222",
    productKey: "mantenimiento",
    productName: "Mantenimiento",
    sku: null,
    sellerId: "u1",
    sellerName: "Ana",
    quantity: 1,
    subtotal: 100,
    tax: 19,
    total: 119,
    ...o,
  };
}

const lines: SalesLine[] = [
  line({}),
  line({ documentId: "inv-1", productKey: "repuesto", productName: "Repuesto", subtotal: 50, tax: 9.5, total: 59.5 }),
  line({ documentId: "inv-2", date: "2026-12-01", customerId: "c2", customerName: "Beta", customerDocument: "800", sellerId: "u2", sellerName: "Luis", subtotal: 200, tax: 38, total: 238 }),
  line({ source: "POS", documentId: "s-1", date: "2026-12-02", customerId: null, customerName: null, customerDocument: null, productKey: "p1", productName: "Cable", sku: "CAB-1", quantity: 3, subtotal: 30, tax: 5.7, total: 35.7 }),
  // Anulacion de la factura inv-2 en diciembre: resta todo.
  line({ documentId: "void:inv-2", date: "2026-12-10", customerId: "c2", customerName: "Beta", customerDocument: "800", sellerId: "u2", sellerName: "Luis", quantity: -1, subtotal: -200, tax: -38, total: -238 }),
];

describe("buildSalesReport", () => {
  it("groups by customer, sorted by sales, with final consumer and voids netted", () => {
    const r = buildSalesReport(lines, "customer");
    expect(r.rows.map((x) => [x.label, x.detail, x.documents, x.subtotal])).toEqual([
      ["Fortal SAS", "900111222", 1, 150],
      ["Consumidor final", null, 1, 30],
      ["Beta", "800", 1, 0],
    ]);
    expect(r.totals).toEqual({ documents: 3, quantity: 5, subtotal: 180, tax: 34.2, total: 214.2 });
    expect(r.rows[0].share).toBe(83.33);
  });

  it("keeps invoice free-text lines apart from POS products with the same key", () => {
    const r = buildSalesReport([...lines, line({ source: "POS", productKey: "mantenimiento", productName: "Mantenimiento POS" })], "product");
    expect(r.rows.filter((x) => x.label.startsWith("Mantenimiento"))).toHaveLength(2);
    expect(r.rows.find((x) => x.label === "Cable")?.detail).toBe("CAB-1");
  });

  it("groups by seller and by month in chronological order", () => {
    expect(buildSalesReport(lines, "seller").rows.map((x) => [x.label, x.subtotal])).toEqual([
      ["Ana", 180],
      ["Luis", 0],
    ]);
    expect(buildSalesReport(lines, "month").rows.map((x) => [x.key, x.label, x.subtotal])).toEqual([
      ["2026-11", "noviembre 2026", 150],
      ["2026-12", "diciembre 2026", 30],
    ]);
  });

  it("returns empty totals without lines", () => {
    expect(buildSalesReport([], "customer")).toEqual({
      groupBy: "customer",
      rows: [],
      totals: { documents: 0, quantity: 0, subtotal: 0, tax: 0, total: 0 },
    });
  });
});
