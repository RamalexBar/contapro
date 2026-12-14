import { createColumnMatcher, downloadWorkbook, readSpreadsheet } from "../../../lib/spreadsheet";
import { parseNumber } from "../../inventory/lib/product-import";
import type { PaidPayrollRowInput } from "../api/payroll.api";

export type PaidField = Exclude<keyof PaidPayrollRowInput, "employeeId">;

/** Columnas de "Nomina ya pagada", en el orden de la plantilla de Excel y del formulario. */
export const PAID_FIELDS: { key: PaidField; label: string; group: "Devengos" | "Deducciones" | "Control"; aliases: string[] }[] = [
  { key: "daysWorked", label: "Dias trabajados", group: "Devengos", aliases: ["dias trabajados", "dias", "dias laborados"] },
  { key: "salary", label: "Salario", group: "Devengos", aliases: ["salario", "sueldo", "basico"] },
  { key: "transportAllowance", label: "Auxilio de transporte", group: "Devengos", aliases: ["auxilio de transporte", "aux transporte", "auxilio transporte"] },
  { key: "overtimeDayHours", label: "Horas extra diurnas (horas)", group: "Devengos", aliases: ["horas extra diurnas horas", "hed horas"] },
  { key: "overtimeDay", label: "Horas extra diurnas (valor)", group: "Devengos", aliases: ["horas extra diurnas valor", "hed valor", "hed"] },
  { key: "overtimeNightHours", label: "Horas extra nocturnas (horas)", group: "Devengos", aliases: ["horas extra nocturnas horas", "hen horas"] },
  { key: "overtimeNight", label: "Horas extra nocturnas (valor)", group: "Devengos", aliases: ["horas extra nocturnas valor", "hen valor", "hen"] },
  { key: "nightSurchargeHours", label: "Recargo nocturno (horas)", group: "Devengos", aliases: ["recargo nocturno horas", "rn horas"] },
  { key: "nightSurcharge", label: "Recargo nocturno (valor)", group: "Devengos", aliases: ["recargo nocturno valor", "rn valor", "recargo nocturno"] },
  { key: "sundayHours", label: "Dominical/festivo (horas)", group: "Devengos", aliases: ["dominical festivo horas", "dominical horas"] },
  { key: "sundaySurcharge", label: "Dominical/festivo (valor)", group: "Devengos", aliases: ["dominical festivo valor", "dominical valor", "dominical"] },
  { key: "commission", label: "Comisiones", group: "Devengos", aliases: ["comisiones", "comision"] },
  { key: "nonSalaryBonus", label: "Bonificacion no salarial", group: "Devengos", aliases: ["bonificacion no salarial", "bonificacion", "bonificaciones"] },
  { key: "vacationDays", label: "Vacaciones (dias)", group: "Devengos", aliases: ["vacaciones dias"] },
  { key: "vacationPay", label: "Vacaciones (valor)", group: "Devengos", aliases: ["vacaciones valor", "vacaciones"] },
  { key: "sickLeaveDays", label: "Incapacidad (dias)", group: "Devengos", aliases: ["incapacidad dias", "incapacidades dias"] },
  { key: "sickLeave", label: "Incapacidad (valor)", group: "Devengos", aliases: ["incapacidad valor", "incapacidades valor", "incapacidad"] },
  { key: "serviceBonusDays", label: "Prima (dias)", group: "Devengos", aliases: ["prima dias"] },
  { key: "serviceBonus", label: "Prima (valor)", group: "Devengos", aliases: ["prima valor", "prima", "prima de servicios"] },
  { key: "severance", label: "Cesantias pagadas", group: "Devengos", aliases: ["cesantias pagadas", "cesantias"] },
  { key: "severanceInterest", label: "Intereses de cesantias", group: "Devengos", aliases: ["intereses de cesantias", "intereses cesantias"] },
  { key: "health", label: "Salud (empleado)", group: "Deducciones", aliases: ["salud empleado", "salud", "eps"] },
  { key: "pension", label: "Pension (empleado)", group: "Deducciones", aliases: ["pension empleado", "pension"] },
  { key: "solidarityFund", label: "Fondo de solidaridad", group: "Deducciones", aliases: ["fondo de solidaridad", "fsp", "fondo solidaridad"] },
  { key: "withholdingTax", label: "Retencion en la fuente", group: "Deducciones", aliases: ["retencion en la fuente", "retencion", "retefuente"] },
  { key: "loanDeduction", label: "Libranzas / prestamos", group: "Deducciones", aliases: ["libranzas prestamos", "libranza", "prestamos", "prestamo"] },
  { key: "otherDeductions", label: "Otros descuentos", group: "Deducciones", aliases: ["otros descuentos", "otras deducciones", "descuentos"] },
  { key: "netPaid", label: "Neto pagado (para revisar)", group: "Control", aliases: ["neto pagado para revisar", "neto pagado", "neto", "total pagado"] },
];

const DOC = "documento" as const;
type Column = PaidField | typeof DOC;
const matcher = createColumnMatcher<Column>(
  [DOC, ...PAID_FIELDS.map((f) => f.key)],
  { [DOC]: ["cedula", "documento", "numero de documento", "identificacion", "cc"], ...Object.fromEntries(PAID_FIELDS.map((f) => [f.key, [f.label.toLowerCase().replace(/[()/]/g, " ").replace(/\s+/g, " ").trim(), ...f.aliases]])) } as Record<Column, string[]>
);

export type PaidValues = Partial<Record<PaidField, string>>;

/** Plantilla con una fila por empleado activo (cedula y nombre ya llenos). */
export async function downloadPaidPayrollTemplate(employees: { documentNumber: string; firstName: string; lastName: string; baseSalary: number }[]) {
  const header = ["Cedula", "Nombre", ...PAID_FIELDS.map((f) => f.label)];
  const rows = employees.map((e) => [e.documentNumber, `${e.firstName} ${e.lastName}`, 30, e.baseSalary]);
  await downloadWorkbook("nomina-ya-pagada.xlsx", "Nomina", [header, ...rows], [14, 28, ...PAID_FIELDS.map(() => 16)]);
}

/** Lee el Excel: devuelve los valores por cedula y los avisos (cedulas que no existen, numeros raros). */
export async function readPaidPayrollSheet(file: File): Promise<{ byDocument: Map<string, PaidValues>; warnings: string[] }> {
  const sheet = await readSpreadsheet(file, matcher.isKnownHeader);
  const mapping = matcher.detectMapping(sheet.headers);
  if (mapping[DOC] === -1) throw new Error("No encontre la columna de la cedula del empleado (\"Cedula\")");
  const byDocument = new Map<string, PaidValues>();
  const warnings: string[] = [];
  for (const row of sheet.rows) {
    const doc = String(row.cells[mapping[DOC]] ?? "").replace(/[^\dA-Za-z]/g, "");
    if (!doc) continue;
    const values: PaidValues = {};
    for (const f of PAID_FIELDS) {
      const index = mapping[f.key];
      if (index === -1) continue;
      const parsed = parseNumber(row.cells[index]);
      if (parsed === null) warnings.push(`Fila ${row.rowNumber}: "${String(row.cells[index])}" no es un numero (${f.label})`);
      else if (parsed !== undefined) values[f.key] = String(parsed);
    }
    byDocument.set(doc, values);
  }
  return { byDocument, warnings };
}

export function toNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

const EARNING_KEYS: PaidField[] = [
  "salary", "transportAllowance", "overtimeDay", "overtimeNight", "nightSurcharge", "sundaySurcharge", "commission",
  "nonSalaryBonus", "vacationPay", "sickLeave", "serviceBonus", "severance", "severanceInterest",
];
const DEDUCTION_KEYS: PaidField[] = ["health", "pension", "solidarityFund", "withholdingTax", "loanDeduction", "otherDeductions"];

export function totalsOf(values: PaidValues): { gross: number; deductions: number; net: number } {
  const sum = (keys: PaidField[]) => Math.round(keys.reduce((s, k) => s + (toNumber(values[k]) ?? 0), 0) * 100) / 100;
  const gross = sum(EARNING_KEYS);
  const deductions = sum(DEDUCTION_KEYS);
  return { gross, deductions, net: Math.round((gross - deductions) * 100) / 100 };
}
