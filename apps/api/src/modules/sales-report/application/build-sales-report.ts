import type { SalesLine } from "../domain/sales-report.reader";

export type SalesGroupBy = "customer" | "product" | "seller" | "month";

export interface SalesReportRow {
  key: string;
  label: string;
  /** NIT/cedula del cliente, referencia del producto o nada. */
  detail: string | null;
  /** Facturas/ventas distintas en las que aparece (no cuenta devoluciones ni anulaciones). */
  documents: number;
  quantity: number;
  subtotal: number;
  tax: number;
  total: number;
  /** Participacion en el subtotal del periodo, en %. */
  share: number;
}

export interface SalesReport {
  groupBy: SalesGroupBy;
  rows: SalesReportRow[];
  totals: { documents: number; quantity: number; subtotal: number; tax: number; total: number };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function groupOf(line: SalesLine, groupBy: SalesGroupBy): { key: string; label: string; detail: string | null } {
  switch (groupBy) {
    case "customer":
      return line.customerId
        ? { key: line.customerId, label: line.customerName ?? "Cliente eliminado", detail: line.customerDocument }
        : { key: "final", label: "Consumidor final", detail: null };
    case "product":
      return { key: `${line.source === "FE" ? "fe" : "pos"}:${line.productKey}`, label: line.productName, detail: line.sku };
    case "seller":
      return { key: line.sellerId, label: line.sellerName, detail: null };
    case "month": {
      const month = line.date.slice(0, 7);
      const [y, m] = month.split("-");
      return { key: month, label: `${MONTHS[Number(m) - 1]} ${y}`, detail: null };
    }
  }
}

/**
 * Agrupa las lineas vendidas como los informes de ventas de Siigo (por cliente, producto, vendedor o mes). Devoluciones
 * y anulaciones llegan como lineas negativas y restan en su grupo. Por mes se ordena cronologicamente (comparativo);
 * lo demas, de mayor a menor venta.
 */
export function buildSalesReport(lines: SalesLine[], groupBy: SalesGroupBy): SalesReport {
  const groups = new Map<string, SalesReportRow & { docs: Set<string> }>();
  const allDocs = new Set<string>();
  for (const line of lines) {
    const g = groupOf(line, groupBy);
    let row = groups.get(g.key);
    if (!row) {
      row = { ...g, documents: 0, quantity: 0, subtotal: 0, tax: 0, total: 0, share: 0, docs: new Set() };
      groups.set(g.key, row);
    }
    if (line.subtotal > 0) {
      row.docs.add(line.documentId);
      allDocs.add(line.documentId);
    }
    row.quantity += line.quantity;
    row.subtotal += line.subtotal;
    row.tax += line.tax;
    row.total += line.total;
  }

  const totalSubtotal = round2([...groups.values()].reduce((s, r) => s + r.subtotal, 0));
  const rows: SalesReportRow[] = [...groups.values()]
    .map(({ docs, ...r }) => ({
      ...r,
      documents: docs.size,
      quantity: round2(r.quantity),
      subtotal: round2(r.subtotal),
      tax: round2(r.tax),
      total: round2(r.total),
      share: totalSubtotal !== 0 ? round2((r.subtotal / totalSubtotal) * 100) : 0,
    }))
    .filter((r) => r.documents > 0 || Math.abs(r.total) >= 0.01);

  if (groupBy === "month") rows.sort((a, b) => a.key.localeCompare(b.key));
  else rows.sort((a, b) => b.subtotal - a.subtotal || a.label.localeCompare(b.label));

  return {
    groupBy,
    rows,
    totals: {
      documents: allDocs.size,
      quantity: round2(rows.reduce((s, r) => s + r.quantity, 0)),
      subtotal: totalSubtotal,
      tax: round2(rows.reduce((s, r) => s + r.tax, 0)),
      total: round2(rows.reduce((s, r) => s + r.total, 0)),
    },
  };
}
