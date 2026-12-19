import type { SiigoInvoiceInput } from "@erp/shared-types";
import { readSpreadsheet } from "../../../lib/spreadsheet";

const norm = (v: unknown) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();

const COLUMNS = {
  type: "tipo transaccion",
  prefix: "numero comprobante",
  number: "consecutivo",
  document: "identificacion",
  name: "nombre tercero",
  date: "fecha elaboracion",
  rowType: "tipo de registro",
  description: "nombre",
  seller: "nombre vendedor",
  quantity: "cantidad",
  unitPrice: "valor unitario",
  discount: "valor desc.",
  tax: "impuesto cargo",
  taxAmount: "valor impuesto cargo",
  total: "total",
  paymentMethod: "forma pago",
  dueDate: "fecha vencimiento",
  observation: "observaciones",
} as const;

/** Fecha de Excel (numero de dias desde 1899-12-30) o texto dd/mm/aaaa -> aaaa-mm-dd. */
function toIsoDate(value: unknown): string | undefined {
  if (typeof value === "number" && value > 0) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000).toISOString().slice(0, 10);
  }
  const text = String(value ?? "").trim();
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
  if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, "0")}-${dmy[1]!.padStart(2, "0")}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  if (/^\d+(\.\d+)?$/.test(text)) return toIsoDate(Number(text));
  return undefined;
}

const num = (v: unknown) => {
  if (typeof v === "number") return v;
  const n = Number(String(v ?? "").replace(/[$\s]/g, "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export interface ParsedSiigoInvoices {
  invoices: SiigoInvoiceInput[];
  /** Otros tipos del archivo (facturas de compra, notas...) que no se importan aqui. */
  skippedOtherTypes: number;
}

/**
 * Lee «Movimiento ventas y compras» de Siigo (Reportes -> Movimiento facturas de venta, exportado a Excel): una fila
 * por linea ("Secuencia") y una fila "Formas de pago" con el total y el medio de pago de cada factura.
 */
export async function readSiigoSalesInvoices(file: File): Promise<ParsedSiigoInvoices> {
  const known = new Set<string>(Object.values(COLUMNS));
  const sheet = await readSpreadsheet(file, (v) => known.has(norm(v)));
  const headers = sheet.headers.map(norm);
  const col = (key: keyof typeof COLUMNS) => headers.indexOf(COLUMNS[key]);
  const missing = (["type", "prefix", "number", "document", "date", "rowType", "total"] as const).filter((k) => col(k) === -1);
  if (missing.length) {
    throw new Error(
      `El archivo no parece el «Movimiento facturas de venta» de Siigo: faltan las columnas ${missing.map((k) => COLUMNS[k]).join(", ")}`
    );
  }

  const byRef = new Map<string, SiigoInvoiceInput>();
  let skippedOtherTypes = 0;
  for (const { cells } of sheet.rows) {
    const get = (key: keyof typeof COLUMNS) => (col(key) === -1 ? "" : cells[col(key)]);
    if (!norm(get("type")).startsWith("factura de venta")) {
      if (String(get("type")).trim()) skippedOtherTypes++;
      continue;
    }
    const reference = `${String(get("prefix")).trim()}-${String(get("number")).trim()}`.toUpperCase();
    let invoice = byRef.get(reference);
    if (!invoice) {
      const issueDate = toIsoDate(get("date"));
      if (!issueDate) continue;
      invoice = {
        reference,
        issueDate,
        customerDocument: String(get("document")).trim(),
        customerName: String(get("name")).trim() || String(get("document")).trim(),
        observation: String(get("observation")).trim() || undefined,
        items: [],
      };
      byRef.set(reference, invoice);
    }
    if (norm(get("rowType")).startsWith("formas de pago")) {
      invoice.total = num(get("total"));
      invoice.paymentMethodName = String(get("paymentMethod")).trim() || undefined;
      continue;
    }
    const taxPercent = Number(/(\d+(?:[.,]\d+)?)\s*%/.exec(String(get("tax")))?.[1]?.replace(",", ".") ?? 0);
    invoice.items.push({
      description: String(get("description")).trim() || "(sin descripción)",
      quantity: num(get("quantity")) || 1,
      unitPrice: num(get("unitPrice")),
      discount: num(get("discount")),
      taxPercent,
      taxAmount: num(get("taxAmount")),
      total: num(get("total")),
    });
    invoice.sellerName ??= String(get("seller")).trim() || undefined;
    invoice.dueDate ??= toIsoDate(get("dueDate"));
  }
  const invoices = [...byRef.values()].filter((i) => i.items.length > 0);
  return { invoices, skippedOtherTypes };
}

export interface CufeEntry {
  /** Consecutivo DIAN (ej. 561 de FE561). */
  consecutive: number;
  dianNumber?: string;
  cufe: string;
}

/** CUFE de los XML de la DIAN (los que se descargan de Siigo) o de texto pegado ("561 <cufe>" por linea). */
export function parseCufeText(text: string): CufeEntry[] {
  const out: CufeEntry[] = [];
  // XML: <cbc:UUID ... schemeName="CUFE-SHA384">...</cbc:UUID> y el numero en <cbc:ID>FE561</cbc:ID>.
  const xmlCufe = /<cbc:UUID[^>]*CUFE[^>]*>\s*([0-9a-f]{40,})\s*</i.exec(text);
  if (xmlCufe) {
    const id = /<cbc:ParentDocumentID>\s*([^<]+)</.exec(text)?.[1] ?? /<cbc:ID>\s*([A-Z]*\d+)\s*</i.exec(text)?.[1];
    const consecutive = Number(/(\d+)\s*$/.exec(id ?? "")?.[1]);
    if (Number.isFinite(consecutive) && consecutive > 0) out.push({ consecutive, dianNumber: id?.trim(), cufe: xmlCufe[1]!.toLowerCase() });
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /([A-Z]*-?\d*-?)?(\d+)\D+?([0-9a-f]{40,})/i.exec(line.trim());
    if (m) out.push({ consecutive: Number(m[2]), dianNumber: m[1] && /^[A-Z]+$/i.test(m[1]) ? `${m[1]}${m[2]}` : undefined, cufe: m[3]!.toLowerCase() });
  }
  return out;
}

/** Amarra cada CUFE a la factura de Siigo con el mismo consecutivo (FE561 -> FV-3-561), solo si es unica. */
export function matchCufes(invoices: SiigoInvoiceInput[], entries: CufeEntry[]) {
  const byConsecutive = new Map<number, string[]>();
  for (const inv of invoices) {
    const n = Number(/(\d+)$/.exec(inv.reference)?.[1]);
    byConsecutive.set(n, [...(byConsecutive.get(n) ?? []), inv.reference]);
  }
  const matched: { reference: string; cufe: string; dianNumber?: string }[] = [];
  const unmatched: number[] = [];
  for (const e of entries) {
    const refs = byConsecutive.get(e.consecutive) ?? [];
    if (refs.length === 1) matched.push({ reference: refs[0]!, cufe: e.cufe, dianNumber: e.dianNumber });
    else unmatched.push(e.consecutive);
  }
  return { matched, unmatched };
}
