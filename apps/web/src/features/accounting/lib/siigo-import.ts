import type { ImportSiigoEntriesInput } from "@erp/shared-types";
import { normalizeHeader } from "../../../lib/spreadsheet";

/**
 * Lectura en el navegador de los archivos exportados de Siigo Nube para pasar la contabilidad
 * historica a Contapro (ver ImportSiigoEntriesUseCase en la API):
 *
 * - "Movimiento auxiliar por cuenta contable en Excel" (Reportes > Contables), un archivo por ano:
 *   una fila por linea de comprobante con cuenta, comprobante (ej. FC-1-305), fecha, tercero,
 *   descripcion, debito y credito. Se agrupan por comprobante.
 * - Opcional, un Excel de plan de cuentas (columnas codigo y nombre, ej. "Listado de cuentas
 *   contables"): da el nombre de los grupos (110505 Caja general) que el auxiliar no trae.
 */

const loadXlsx = () => import("xlsx");

type Entry = ImportSiigoEntriesInput["entries"][number];

const PUC_CLASS_NAMES: Record<string, string> = {
  "1": "Activo",
  "2": "Pasivo",
  "3": "Patrimonio",
  "4": "Ingresos",
  "5": "Gastos",
  "6": "Costos de ventas",
  "7": "Costos de produccion o de operacion",
};

export interface SiigoParsed {
  entries: Entry[];
  /** Cuentas que aparecen en los archivos, con el nombre mas especifico conocido. */
  accounts: Map<string, string>;
  files: { name: string; kind: "ledger" | "chart" | "unknown"; detail: string }[];
}

const LEDGER_COLUMNS = {
  code: ["codigo cuenta contable"],
  accountName: ["cuenta contable"],
  reference: ["comprobante"],
  date: ["fecha elaboracion"],
  document: ["identificacion"],
  thirdPartyName: ["nombre tercero"],
  description: ["descripcion"],
  detail: ["detalle"],
  debit: ["debito"],
  credit: ["credito"],
} as const;
type LedgerColumn = keyof typeof LEDGER_COLUMNS;

function findColumns(headers: string[], spec: Record<string, readonly string[]>): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(spec)) {
    const index = headers.findIndex((h) => aliases.includes(h));
    if (index < 0) return null;
    out[key] = index;
  }
  return out;
}

function text(value: unknown): string {
  return String(value ?? "").trim();
}

function amount(value: unknown): number {
  if (typeof value === "number") return value;
  const raw = text(value);
  if (!raw) return 0;
  // "1.234.567,89" (formato colombiano) o "1234567.89"
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const n = Number(normalized.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/** "24-01-2026", "24/01/2026" o fecha/serial de Excel -> "2026-01-24". */
export function siigoDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && value > 20000) {
    const d = new Date(Math.round((value - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const m = text(value).match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
}

export async function readSiigoFiles(files: File[]): Promise<SiigoParsed> {
  const XLSX = await loadXlsx();
  const byReference = new Map<string, Entry>();
  const accounts = new Map<string, string>();
  const groupNames = new Map<string, string>();
  const result: SiigoParsed = { entries: [], accounts, files: [] };

  for (const file of files) {
    const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const sheet = workbook.Sheets[workbook.SheetNames[0]!]!;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: "" });

    let handled = false;
    for (let h = 0; h < Math.min(rows.length, 15) && !handled; h++) {
      const headers = (rows[h] ?? []).map(normalizeHeader);
      const ledger = findColumns(headers, LEDGER_COLUMNS) as Record<LedgerColumn, number> | null;
      if (ledger) {
        handled = true;
        let lines = 0;
        const years = new Set<string>();
        for (const row of rows.slice(h + 1)) {
          const code = text(row[ledger.code]).replace(/\D/g, "");
          if (!code) continue;
          if (!/^\d+$/.test(text(row[ledger.code]))) continue;
          const name = text(row[ledger.accountName]);
          if (name) accounts.set(code, name);
          const reference = text(row[ledger.reference]);
          if (!reference) continue; // fila de solo saldo inicial: no es un movimiento
          const date = siigoDate(row[ledger.date]);
          if (!date) continue;
          years.add(date.slice(0, 4));
          const thirdPartyName = text(row[ledger.thirdPartyName]);
          const entry = byReference.get(reference) ?? {
            reference,
            date,
            description: `Siigo ${reference}${thirdPartyName ? ` - ${thirdPartyName}` : ""}`.slice(0, 300),
            lines: [],
          };
          entry.lines.push({
            accountCode: code,
            debit: amount(row[ledger.debit]),
            credit: amount(row[ledger.credit]),
            description: (text(row[ledger.description]) || text(row[ledger.detail])).slice(0, 300) || undefined,
            thirdPartyDocument: text(row[ledger.document]) || undefined,
            thirdPartyName: thirdPartyName.slice(0, 200) || undefined,
          });
          byReference.set(reference, entry);
          lines += 1;
        }
        result.files.push({ name: file.name, kind: "ledger", detail: `${lines} lineas de ${[...years].sort().join(", ") || "sin movimientos"}` });
        continue;
      }
      const chart = findColumns(headers, { code: ["codigo", "codigo cuenta", "codigo cuenta contable"], name: ["nombre", "nombre cuenta", "cuenta contable"] }) as Record<"code" | "name", number> | null;
      if (chart) {
        handled = true;
        let count = 0;
        for (const row of rows.slice(h + 1)) {
          const code = text(row[chart.code]).replace(/\D/g, "");
          const name = text(row[chart.name]);
          if (code && name) {
            groupNames.set(code, name);
            count += 1;
          }
        }
        result.files.push({ name: file.name, kind: "chart", detail: `${count} cuentas` });
      }
    }
    if (!handled) {
      result.files.push({ name: file.name, kind: "unknown", detail: "No es un auxiliar por cuenta contable ni un plan de cuentas de Siigo" });
    }
  }

  // Clase (1 digito, nombre PUC; ej. la 7 no viene en el PUC precargado de Contapro) y grupos
  // (2, 4 y 6 digitos) de las cuentas usadas, estos con el nombre del plan de cuentas si se subio.
  for (const code of [...accounts.keys()]) {
    const cls = code.charAt(0);
    if (PUC_CLASS_NAMES[cls] && !accounts.has(cls)) accounts.set(cls, groupNames.get(cls) ?? PUC_CLASS_NAMES[cls]!);
  }
  for (const code of [...accounts.keys()]) {
    if (code.length === 1) continue;
    for (const len of [2, 4, 6]) {
      const prefix = code.slice(0, len);
      if (prefix.length < code.length && groupNames.has(prefix) && !accounts.has(prefix)) accounts.set(prefix, groupNames.get(prefix)!);
    }
  }
  for (const [code, name] of groupNames) if (accounts.has(code)) accounts.set(code, name);

  result.entries = [...byReference.values()].sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
  return result;
}

/** Lotes para no mandar miles de comprobantes en un solo request. */
export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
