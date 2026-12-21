import { AppError } from "../../../../shared/errors/app-error";
import type { IDianReceivedStore, KnownSupplier, RegisteredExpenseRef, RegisteredPurchaseRef } from "../../domain/dian-received.store";

/**
 * Causacion de facturas de compra a partir del listado de "Documentos recibidos" del portal de la DIAN
 * (catalogo-vpfe.dian.gov.co -> Documentos -> Recibidos -> Exportar a Excel). Factus no ofrece la descarga
 * automatica de lo recibido, asi que el representante legal exporta ese Excel y Contapro lo cruza con lo
 * ya causado: dice que facturas faltan por causar y prellena la compra de cada una.
 *
 * Las columnas se buscan por nombre (sin tildes ni mayusculas), no por posicion: la DIAN ha cambiado el
 * orden de ese Excel mas de una vez.
 */

export type DianDocumentKind = "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";

export interface DianReceivedDocument {
  row: number;
  kind: DianDocumentKind;
  typeLabel: string;
  cufe: string;
  prefix: string;
  folio: string;
  /** Prefijo + folio, como lo escribe el proveedor en la factura (ej. "FE1234"). */
  number: string;
  issueDate: string | null;
  issuerNit: string;
  issuerName: string;
  receiverNit: string | null;
  iva: number;
  total: number;
}

export type DianReceivedStatus = "CAUSADA" | "POSIBLE" | "PENDIENTE" | "NOTA";

export interface DianReceivedRow extends DianReceivedDocument {
  status: DianReceivedStatus;
  /** Por que se dio por causada o posible (ej. "Compra FC-1-300"). */
  matchedLabel: string | null;
  matchedPurchaseId: string | null;
  /** Proveedor que ya existe en Contapro con ese NIT. */
  supplier: { id: string; name: string } | null;
  /** Valores con que se prellena la compra: subtotal = total - IVA (INC y otros impuestos van al costo). */
  subtotal: number;
}

export interface DianReceivedReview {
  rows: DianReceivedRow[];
  summary: { invoices: number; caused: number; possible: number; pending: number; pendingTotal: number; notes: number };
  /** Filas que se saltaron y por que (otro receptor, documentos emitidos, tipos que no son facturas). */
  warnings: string[];
}

const MAX_ROWS = 5000;

export function normHeader(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** Solo los digitos del NIT, sin digito de verificacion ("900.123.456-7" -> "900123456"). */
export function nitDigits(value: unknown): string {
  const text = String(value ?? "").trim();
  const base = text.includes("-") ? text.slice(0, text.lastIndexOf("-")) : text;
  return base.replace(/\D/g, "");
}

/** Numero de factura comparable: sin espacios, guiones ni ceros a la izquierda del consecutivo. */
export function normInvoiceNumber(value: unknown): string {
  const text = String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = /^([A-Z]*)0*(\d+)$/.exec(text);
  return m ? `${m[1]}${m[2]}` : text;
}

/** Valores del Excel: numero, "1.234.567,89", "1234567.89" o "$ 1,234,567". */
export function parseAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  let text = String(value ?? "").replace(/[$\s]/g, "");
  if (!text) return 0;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    text = text.split(thousands).join("").replace(decimal, ".");
  } else if (lastComma >= 0) {
    text = /,\d{1,2}$/.test(text) && text.split(",").length === 2 ? text.replace(",", ".") : text.split(",").join("");
  } else if (lastDot >= 0 && (text.split(".").length > 2 || /\.\d{3}$/.test(text))) {
    text = text.split(".").join("");
  }
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

/** Fecha del Excel (serial de Excel, "dd-mm-yyyy", "dd/mm/yyyy hh:mm" o "yyyy-mm-dd") a "YYYY-MM-DD". */
export function parseDianDate(value: unknown): string | null {
  if (typeof value === "number" && value > 20000 && value < 80000) {
    return new Date(Math.round((value - 25569) * 86_400_000)).toISOString().slice(0, 10);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = String(value ?? "").trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(text);
  if (m) return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return null;
}

type Field = "type" | "cufe" | "prefix" | "folio" | "issueDate" | "issuerNit" | "issuerName" | "receiverNit" | "iva" | "total" | "group";

const FIELD_MATCHERS: Record<Field, (h: string) => boolean> = {
  type: (h) => h === "tipodedocumento" || h === "tipodocumento" || h === "tipo",
  cufe: (h) => h.startsWith("cufe") || h.startsWith("cude"),
  prefix: (h) => h === "prefijo",
  folio: (h) => h === "folio" || h === "numero" || h === "numerodocumento" || h === "consecutivo",
  issueDate: (h) => h === "fechaemision" || h === "fechadeemision" || h === "fechaexpedicion",
  issuerNit: (h) => h === "nitemisor" || h === "nitdelemisor" || h === "nitfacturador",
  issuerName: (h) => h === "nombreemisor" || h === "nombredelemisor" || h === "razonsocialemisor" || h === "nombrefacturador",
  receiverNit: (h) => h === "nitreceptor" || h === "nitdelreceptor" || h === "nitadquiriente",
  iva: (h) => h === "iva",
  total: (h) => h === "total" || h === "valortotal" || h === "totalfactura",
  group: (h) => h === "grupo",
};
const REQUIRED: Field[] = ["cufe", "folio", "issuerNit", "issuerName", "total"];
const LABELS: Record<Field, string> = {
  type: "Tipo de documento",
  cufe: "CUFE/CUDE",
  prefix: "Prefijo",
  folio: "Folio",
  issueDate: "Fecha Emisión",
  issuerNit: "NIT Emisor",
  issuerName: "Nombre Emisor",
  receiverNit: "NIT Receptor",
  iva: "IVA",
  total: "Total",
  group: "Grupo",
};

function documentKind(typeLabel: string): DianDocumentKind | null {
  const t = normHeader(typeLabel);
  if (!t) return "INVOICE"; // sin columna de tipo: todo lo que tenga CUFE se toma como factura
  if (t.includes("notacredito")) return "CREDIT_NOTE";
  if (t.includes("notadebito")) return "DEBIT_NOTE";
  if (t.includes("factura") || t.includes("documentoequivalente")) return "INVOICE";
  return null; // Application response, documentos soporte emitidos por uno, etc.
}

/** Lee la hoja (filas x columnas, tal como sale del Excel) y devuelve los documentos recibidos. */
export function parseDianReceivedSheet(sheet: unknown[][], companyNit: string | null): { documents: DianReceivedDocument[]; warnings: string[] } {
  const headerIndex = sheet.slice(0, 20).findIndex((r) => {
    const h = (r ?? []).map(normHeader);
    return h.some(FIELD_MATCHERS.cufe) && h.some(FIELD_MATCHERS.issuerNit);
  });
  if (headerIndex < 0) {
    throw new AppError("No se encontraron las columnas del listado de la DIAN (CUFE/CUDE y NIT Emisor). Exporte «Documentos recibidos» a Excel desde el portal de la DIAN y súbalo sin modificar.", 422, "DIAN_RECEIVED_INVALID");
  }
  const headers = (sheet[headerIndex] ?? []).map(normHeader);
  const col = {} as Record<Field, number>;
  for (const field of Object.keys(FIELD_MATCHERS) as Field[]) col[field] = headers.findIndex(FIELD_MATCHERS[field]);
  const missing = REQUIRED.filter((f) => col[f] < 0);
  if (missing.length) {
    throw new AppError(`Al Excel le faltan columnas: ${missing.map((f) => LABELS[f]).join(", ")}.`, 422, "DIAN_RECEIVED_INVALID");
  }

  const company = nitDigits(companyNit);
  const documents: DianReceivedDocument[] = [];
  let emitted = 0;
  let otherReceiver = 0;
  const otherTypes = new Map<string, number>();
  const seen = new Set<string>();
  const body = sheet.slice(headerIndex + 1);
  if (body.length > MAX_ROWS) throw new AppError(`El Excel tiene más de ${MAX_ROWS} filas: expórtelo por meses.`, 422, "DIAN_RECEIVED_INVALID");

  body.forEach((r, i) => {
    const cell = (f: Field) => (col[f] >= 0 ? (r ?? [])[col[f]] : undefined);
    const cufe = String(cell("cufe") ?? "").trim().toLowerCase();
    if (!cufe) return;
    if (col.group >= 0 && normHeader(cell("group")).startsWith("emitido")) {
      emitted++;
      return;
    }
    const typeLabel = String(cell("type") ?? "").trim();
    const kind = documentKind(typeLabel);
    if (!kind) {
      otherTypes.set(typeLabel, (otherTypes.get(typeLabel) ?? 0) + 1);
      return;
    }
    const receiverNit = col.receiverNit >= 0 ? nitDigits(cell("receiverNit")) || null : null;
    if (company && receiverNit && receiverNit !== company) {
      otherReceiver++;
      return;
    }
    if (seen.has(cufe)) return;
    seen.add(cufe);
    const prefix = String(cell("prefix") ?? "").trim().toUpperCase();
    const folio = String(cell("folio") ?? "").trim().toUpperCase();
    const number = prefix && !folio.startsWith(prefix) ? `${prefix}${folio}` : folio;
    documents.push({
      row: headerIndex + i + 2,
      kind,
      typeLabel: typeLabel || "Factura electrónica",
      cufe,
      prefix,
      folio,
      number,
      issueDate: parseDianDate(cell("issueDate")),
      issuerNit: nitDigits(cell("issuerNit")),
      issuerName: String(cell("issuerName") ?? "").trim(),
      receiverNit,
      iva: Math.round(parseAmount(cell("iva")) * 100) / 100,
      total: Math.round(parseAmount(cell("total")) * 100) / 100,
    });
  });

  const warnings: string[] = [];
  if (emitted) warnings.push(`Se omitieron ${emitted} documento(s) del grupo «Emitido» (son de la empresa, no de proveedores).`);
  if (otherReceiver) warnings.push(`Se omitieron ${otherReceiver} documento(s) dirigidos a otro NIT receptor.`);
  for (const [label, n] of otherTypes) warnings.push(`Se omitieron ${n} documento(s) de tipo «${label || "sin tipo"}».`);
  return { documents, warnings };
}

const DAY = 86_400_000;
const POSSIBLE_WINDOW_DAYS = 45;

/** Cruza los documentos recibidos con las compras y gastos ya registrados. */
export function classifyDianReceived(
  documents: DianReceivedDocument[],
  purchases: RegisteredPurchaseRef[],
  expenses: RegisteredExpenseRef[],
  suppliers: KnownSupplier[]
): DianReceivedRow[] {
  const supplierByNit = new Map<string, KnownSupplier>();
  for (const s of suppliers) {
    const nit = nitDigits(s.nit);
    if (nit && !supplierByNit.has(nit)) supplierByNit.set(nit, s);
  }
  const usedPurchases = new Set<string>();
  const usedExpenses = new Set<string>();
  const rows: DianReceivedRow[] = documents.map((d) => {
    const supplier = supplierByNit.get(d.issuerNit);
    return {
      ...d,
      status: d.kind === "INVOICE" ? "PENDIENTE" : "NOTA",
      matchedLabel: null,
      matchedPurchaseId: null,
      supplier: supplier ? { id: supplier.id, name: supplier.name } : null,
      subtotal: Math.round((d.total - d.iva) * 100) / 100,
    };
  });
  const invoices = rows.filter((r) => r.status === "PENDIENTE");
  const markCaused = (row: DianReceivedRow, p: RegisteredPurchaseRef, status: DianReceivedStatus) => {
    usedPurchases.add(p.id);
    row.status = status;
    row.matchedPurchaseId = p.id;
    row.matchedLabel = `Compra ${p.label}`;
  };

  // 1) Mismo CUFE (compra importada del XML o con su CUFE digitado).
  const byCufe = new Map(purchases.filter((p) => p.cufe).map((p) => [p.cufe!.toLowerCase(), p]));
  for (const row of invoices) {
    const p = byCufe.get(row.cufe);
    if (p && !usedPurchases.has(p.id)) markCaused(row, p, "CAUSADA");
  }
  // 2) Mismo proveedor y mismo numero ("FE-1234", "FE1234" o solo "1234").
  for (const row of invoices) {
    if (row.status !== "PENDIENTE") continue;
    const full = normInvoiceNumber(row.number);
    const folio = normInvoiceNumber(row.folio);
    const p = purchases.find((x) => {
      if (usedPurchases.has(x.id) || nitDigits(x.supplierNit) !== row.issuerNit) return false;
      const n = normInvoiceNumber(x.invoiceNumber);
      return n === full || n === folio;
    });
    if (p) markCaused(row, p, "CAUSADA");
  }
  // 3) Posible: mismo proveedor (o beneficiario del gasto), mismo total y fecha cercana, distinto numero.
  const near = (a: string | null, b: Date) => !a || Math.abs(Date.parse(a) - b.getTime()) <= POSSIBLE_WINDOW_DAYS * DAY;
  for (const row of invoices) {
    if (row.status !== "PENDIENTE") continue;
    const p = purchases.find(
      (x) => !usedPurchases.has(x.id) && nitDigits(x.supplierNit) === row.issuerNit && Math.abs(x.total - row.total) <= 1 && near(row.issueDate, x.date)
    );
    if (p) {
      markCaused(row, p, "POSIBLE");
      continue;
    }
    const e = expenses.find(
      (x) => !usedExpenses.has(x.id) && nitDigits(x.payeeDocumentNumber) === row.issuerNit && Math.abs(x.total - row.total) <= 1 && near(row.issueDate, x.date)
    );
    if (e) {
      usedExpenses.add(e.id);
      row.status = "POSIBLE";
      row.matchedLabel = `Gasto ${e.payeeName} ${e.date.toISOString().slice(0, 10)}`;
    }
  }
  return rows.sort((a, b) => (a.issueDate ?? "").localeCompare(b.issueDate ?? "") || a.row - b.row);
}

export class ReviewDianReceivedUseCase {
  constructor(private readonly store: IDianReceivedStore) {}

  async execute(sheet: unknown[][]): Promise<DianReceivedReview> {
    const companyNit = await this.store.companyNit();
    const { documents, warnings } = parseDianReceivedSheet(sheet, companyNit);
    const dates = documents.map((d) => d.issueDate).filter((d): d is string => !!d).sort();
    const from = new Date(Date.parse(dates[0] ?? "2000-01-01") - 120 * DAY);
    const to = new Date(Date.parse(dates.at(-1) ?? new Date().toISOString().slice(0, 10)) + 120 * DAY);
    const [purchases, expenses, suppliers] = await Promise.all([this.store.purchases(from, to), this.store.expenses(from, to), this.store.suppliers()]);
    const rows = classifyDianReceived(documents, purchases, expenses, suppliers);
    const invoices = rows.filter((r) => r.kind === "INVOICE");
    const pending = invoices.filter((r) => r.status === "PENDIENTE");
    return {
      rows,
      warnings,
      summary: {
        invoices: invoices.length,
        caused: invoices.filter((r) => r.status === "CAUSADA").length,
        possible: invoices.filter((r) => r.status === "POSIBLE").length,
        pending: pending.length,
        pendingTotal: Math.round(pending.reduce((s, r) => s + r.total, 0) * 100) / 100,
        notes: rows.length - invoices.length,
      },
    };
  }
}
