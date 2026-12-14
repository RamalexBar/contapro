import type { CreateEmployeeInput } from "@erp/shared-types";
import { createColumnMatcher, downloadWorkbook, normalizeHeader, parseText, readSpreadsheet } from "../../../lib/spreadsheet";
import { parseNumber } from "../../inventory/lib/product-import";

/**
 * Importacion de empleados desde Excel, 100% en el navegador: cada fila valida se crea con el
 * mismo POST /employees del formulario (sin endpoint masivo propio), y si trae fecha de retiro se
 * da de baja enseguida con POST /employees/:id/deactivate -- asi se pueden cargar empleados que ya
 * salieron y que hay que reportar en nominas atrasadas.
 */

type Field =
  | "documentType"
  | "documentNumber"
  | "firstName"
  | "middleName"
  | "lastName"
  | "secondLastName"
  | "position"
  | "contractType"
  | "salaryType"
  | "baseSalary"
  | "weeklyHours"
  | "hireDate"
  | "terminationDate"
  | "address"
  | "phone"
  | "email"
  | "eps"
  | "pensionFund"
  | "arlRiskLevel"
  | "compensationFund"
  | "bankName"
  | "bankAccountNumber";

export const EMPLOYEE_FIELDS: { key: Field; label: string; required?: boolean; width: number; aliases: string[] }[] = [
  { key: "documentType", label: "Tipo de documento", width: 12, aliases: ["tipo de documento", "tipo documento", "tipo doc", "tipo id"] },
  { key: "documentNumber", label: "Cedula", required: true, width: 14, aliases: ["cedula", "documento", "numero de documento", "identificacion", "cc", "no documento"] },
  { key: "firstName", label: "Primer nombre", required: true, width: 16, aliases: ["primer nombre", "nombres", "nombre"] },
  { key: "middleName", label: "Segundo nombre", width: 16, aliases: ["segundo nombre", "otros nombres"] },
  { key: "lastName", label: "Primer apellido", required: true, width: 16, aliases: ["primer apellido", "apellidos", "apellido"] },
  { key: "secondLastName", label: "Segundo apellido", width: 16, aliases: ["segundo apellido"] },
  { key: "position", label: "Cargo", required: true, width: 20, aliases: ["cargo", "puesto", "oficio"] },
  { key: "contractType", label: "Tipo de contrato", required: true, width: 16, aliases: ["tipo de contrato", "contrato", "tipo contrato"] },
  { key: "salaryType", label: "Tipo de salario", width: 14, aliases: ["tipo de salario", "tipo salario"] },
  { key: "baseSalary", label: "Salario basico", required: true, width: 14, aliases: ["salario basico", "salario", "sueldo", "basico", "salario base"] },
  { key: "weeklyHours", label: "Horas por semana", width: 12, aliases: ["horas por semana", "horas semanales"] },
  { key: "hireDate", label: "Fecha de ingreso", required: true, width: 14, aliases: ["fecha de ingreso", "fecha ingreso", "ingreso", "fecha de contratacion"] },
  { key: "terminationDate", label: "Fecha de retiro", width: 14, aliases: ["fecha de retiro", "fecha retiro", "retiro", "fecha de salida"] },
  { key: "address", label: "Direccion", width: 26, aliases: ["direccion", "direccion de residencia", "domicilio"] },
  { key: "phone", label: "Telefono", width: 14, aliases: ["telefono", "celular", "movil"] },
  { key: "email", label: "Correo", width: 24, aliases: ["correo", "email", "correo electronico", "e mail"] },
  { key: "eps", label: "EPS", width: 16, aliases: ["eps", "salud"] },
  { key: "pensionFund", label: "Fondo de pension", width: 16, aliases: ["fondo de pension", "fondo de pensiones", "pension", "afp"] },
  { key: "arlRiskLevel", label: "Nivel de riesgo ARL", width: 12, aliases: ["nivel de riesgo arl", "riesgo arl", "nivel arl", "arl", "nivel de riesgo"] },
  { key: "compensationFund", label: "Caja de compensacion", width: 18, aliases: ["caja de compensacion", "caja", "ccf"] },
  { key: "bankName", label: "Banco", width: 16, aliases: ["banco", "entidad bancaria"] },
  { key: "bankAccountNumber", label: "Numero de cuenta", width: 18, aliases: ["numero de cuenta", "cuenta bancaria", "cuenta", "no cuenta"] },
];

const matcher = createColumnMatcher<Field>(
  EMPLOYEE_FIELDS.map((f) => f.key),
  Object.fromEntries(EMPLOYEE_FIELDS.map((f) => [f.key, [normalizeHeader(f.label), ...f.aliases]])) as Record<Field, string[]>
);

export async function downloadEmployeeTemplate() {
  const header = EMPLOYEE_FIELDS.map((f) => (f.required ? `${f.label} *` : f.label));
  const example = [
    "CC", "1088000000", "Juan", "Carlos", "Perez", "Gomez", "Tecnico", "Indefinido", "Ordinario", 1750905, "", "2025-03-01", "",
    "Calle 1 # 2-3, Pereira", "3000000000", "juan@correo.com", "Nueva EPS", "Porvenir", "I", "Comfamiliar", "Bancolombia", "00000000000",
  ];
  const help = [
    "CC, CE, PA, TI", "Sin puntos", "", "", "", "", "", "Indefinido, Termino fijo, Obra o labor, Aprendizaje", "Ordinario o Integral", "",
    "Vacio = jornada completa", "dd/mm/aaaa", "Solo si ya se retiro", "", "", "", "", "", "I a V", "", "", "",
  ];
  await downloadWorkbook("plantilla-empleados.xlsx", "Empleados", [header, example, help], EMPLOYEE_FIELDS.map((f) => f.width));
}

/** Fecha de Excel (numero de serie), "dd/mm/aaaa", "dd-mm-aaaa" o "aaaa-mm-dd" -> "aaaa-mm-dd". */
export function parseDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null || String(value).trim() === "") return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 1) return null;
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  let y: number, m: number, d: number;
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

const DOCUMENT_TYPES = ["CC", "CE", "TI", "PA", "PEP", "PPT", "NIT", "RC"];
function parseDocumentType(value: unknown): string | null {
  const text = normalizeHeader(value);
  if (!text) return "CC";
  if (DOCUMENT_TYPES.includes(text.toUpperCase())) return text.toUpperCase();
  if (text.includes("extranjer")) return "CE";
  if (text.includes("pasaporte")) return "PA";
  if (text.includes("tarjeta")) return "TI";
  if (text.includes("permiso por proteccion")) return "PPT";
  if (text.includes("permiso especial")) return "PEP";
  if (text.includes("ciudadan") || text === "cedula") return "CC";
  return null;
}

type ContractType = CreateEmployeeInput["contractType"];
function parseContractType(value: unknown): ContractType | null {
  const text = normalizeHeader(value);
  if (!text) return null;
  if (text.includes("indefinid")) return "INDEFINITE";
  if (text.includes("fijo")) return "FIXED_TERM";
  if (text.includes("obra") || text.includes("labor")) return "SERVICE";
  if (text.includes("aprendiz")) return "LEARNING";
  return null;
}

const ARL = ["I", "II", "III", "IV", "V"] as const;
function parseArl(value: unknown): (typeof ARL)[number] | null | undefined {
  const text = normalizeHeader(value).replace(/^(nivel|riesgo|clase)\s*/g, "").toUpperCase();
  if (!text) return undefined;
  if ((ARL as readonly string[]).includes(text)) return text as (typeof ARL)[number];
  const n = Number(text);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? ARL[n - 1] : null;
}

export interface EmployeeImportRow {
  rowNumber: number;
  /** Nombre para mostrar en la revision. */
  name: string;
  documentNumber: string;
  input?: Omit<CreateEmployeeInput, "branchId">;
  terminationDate?: string;
  errors: string[];
}

export async function readEmployeeSheet(file: File): Promise<{ rows: EmployeeImportRow[]; missingColumns: string[] }> {
  const sheet = await readSpreadsheet(file, matcher.isKnownHeader);
  const mapping = matcher.detectMapping(sheet.headers);
  const missingColumns = EMPLOYEE_FIELDS.filter((f) => f.required && mapping[f.key] === -1).map((f) => f.label);
  if (missingColumns.length > 0) return { rows: [], missingColumns };

  const cell = (cells: unknown[], key: Field) => (mapping[key] === -1 ? undefined : cells[mapping[key]]);
  const text = (cells: unknown[], key: Field) => parseText(cell(cells, key));

  const rows: EmployeeImportRow[] = [];
  for (const { rowNumber, cells } of sheet.rows) {
    const documentNumber = String(cell(cells, "documentNumber") ?? "").replace(/[^\dA-Za-z]/g, "");
    // La fila de ayuda de la plantilla ("Sin puntos", "dd/mm/aaaa"...) no es un empleado.
    if (!documentNumber || !/\d/.test(documentNumber)) continue;
    const errors: string[] = [];
    const firstName = text(cells, "firstName");
    const lastName = text(cells, "lastName");
    const position = text(cells, "position");
    if (!firstName) errors.push("Falta el primer nombre");
    if (!lastName) errors.push("Falta el primer apellido");
    if (!position) errors.push("Falta el cargo");

    const documentType = parseDocumentType(cell(cells, "documentType"));
    if (!documentType) errors.push(`Tipo de documento "${String(cell(cells, "documentType"))}" no reconocido`);
    const contractType = parseContractType(cell(cells, "contractType"));
    if (!contractType) errors.push("Tipo de contrato vacio o no reconocido (Indefinido, Termino fijo, Obra o labor, Aprendizaje)");
    const salaryType = normalizeHeader(cell(cells, "salaryType")).includes("integral") ? "INTEGRAL" : "ORDINARY";

    const baseSalary = parseNumber(cell(cells, "baseSalary"));
    if (baseSalary === undefined) errors.push("Falta el salario basico");
    else if (baseSalary === null || baseSalary <= 0) errors.push("El salario basico no es un numero valido");

    const weeklyRaw = parseNumber(cell(cells, "weeklyHours"));
    if (weeklyRaw !== undefined && (weeklyRaw === null || !Number.isInteger(weeklyRaw) || weeklyRaw < 1 || weeklyRaw > 47))
      errors.push("Horas por semana debe ser un numero entero entre 1 y 47");

    const hireDate = parseDate(cell(cells, "hireDate"));
    if (hireDate === undefined) errors.push("Falta la fecha de ingreso");
    else if (hireDate === null) errors.push("La fecha de ingreso no es valida (use dd/mm/aaaa)");
    const terminationDate = parseDate(cell(cells, "terminationDate"));
    if (terminationDate === null) errors.push("La fecha de retiro no es valida (use dd/mm/aaaa)");
    if (hireDate && terminationDate && terminationDate < hireDate) errors.push("La fecha de retiro es anterior a la de ingreso");

    const arlRiskLevel = parseArl(cell(cells, "arlRiskLevel"));
    if (arlRiskLevel === null) errors.push("Nivel de riesgo ARL debe ser I, II, III, IV o V");

    const email = text(cells, "email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push(`Correo "${email}" no es valido`);

    const name = [firstName, text(cells, "middleName"), lastName, text(cells, "secondLastName")].filter(Boolean).join(" ");
    const row: EmployeeImportRow = { rowNumber, name, documentNumber, errors };
    if (errors.length === 0) {
      row.input = {
        documentType: documentType!,
        documentNumber,
        firstName: firstName!,
        middleName: text(cells, "middleName"),
        lastName: lastName!,
        secondLastName: text(cells, "secondLastName"),
        position: position!,
        contractType: contractType!,
        salaryType,
        baseSalary: baseSalary as number,
        weeklyHours: (weeklyRaw as number | undefined) ?? null,
        hireDate: new Date(hireDate!),
        address: text(cells, "address"),
        phone: text(cells, "phone"),
        email,
        eps: text(cells, "eps"),
        pensionFund: text(cells, "pensionFund"),
        arlRiskLevel: arlRiskLevel ?? "I",
        compensationFund: text(cells, "compensationFund"),
        bankName: text(cells, "bankName"),
        bankAccountNumber: text(cells, "bankAccountNumber"),
      };
      if (terminationDate) row.terminationDate = terminationDate;
    }
    rows.push(row);
  }

  // Cedula repetida dentro del mismo archivo.
  const seen = new Map<string, number>();
  for (const row of rows) {
    const first = seen.get(row.documentNumber);
    if (first !== undefined) {
      row.errors.push(`Cedula repetida (ya esta en la fila ${first})`);
      row.input = undefined;
    } else seen.set(row.documentNumber, row.rowNumber);
  }
  return { rows, missingColumns };
}
