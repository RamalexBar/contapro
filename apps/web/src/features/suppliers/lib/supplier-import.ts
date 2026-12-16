import { findDaneMunicipality, parseNitInput, searchDaneMunicipalities } from "@erp/shared-utils";
import { createColumnMatcher, downloadWorkbook, normalizeHeader, parseText, readSpreadsheet } from "../../../lib/spreadsheet";
import type { CreateSupplierInput } from "../api/supplier.api";

/**
 * Importacion de proveedores desde Excel o CSV, 100% en el navegador: cada fila valida se crea con
 * el mismo POST /suppliers del formulario (sin endpoint masivo). Lee la plantilla propia y tambien
 * el listado de terceros que exportan otros programas (Siigo, World Office...): nombre o razon
 * social, o nombres + apellidos por separado; tipo de documento por sigla, nombre o codigo DIAN
 * (31 NIT, 13 CC, 22 CE); municipio por codigo DANE o por nombre; responsabilidades fiscales
 * (O-13 gran contribuyente, O-15 autorretenedor, O-47 regimen simple).
 */

type Field =
  | "name"
  | "firstNames"
  | "lastNames"
  | "documentType"
  | "nit"
  | "contactName"
  | "phone"
  | "email"
  | "address"
  | "municipality"
  | "isObligatedToInvoice"
  | "incomeTaxDeclarant"
  | "simpleTaxRegime"
  | "selfWithholder"
  | "largeTaxpayer"
  | "fiscalResponsibilities"
  | "thirdPartyType";

export const SUPPLIER_FIELDS: { key: Field; label: string; required?: boolean; inTemplate?: boolean; width: number; aliases: string[] }[] = [
  { key: "name", label: "Nombre o razon social", required: true, inTemplate: true, width: 30, aliases: ["nombre", "razon social", "nombre completo", "nombre del tercero", "nombre tercero", "proveedor", "nombre proveedor", "tercero"] },
  { key: "firstNames", label: "Nombres", width: 16, aliases: ["nombres", "nombres del tercero", "primer nombre"] },
  { key: "lastNames", label: "Apellidos", width: 16, aliases: ["apellidos", "apellidos del tercero", "primer apellido"] },
  { key: "documentType", label: "Tipo de documento", inTemplate: true, width: 12, aliases: ["tipo de documento", "tipo documento", "tipo de identificacion", "tipo identificacion", "tipo id", "tipo doc"] },
  { key: "nit", label: "NIT o cedula", required: true, inTemplate: true, width: 16, aliases: ["nit o cedula", "nit", "cedula", "identificacion", "numero de identificacion", "numero identificacion", "numero de documento", "documento", "nit cc", "no identificacion"] },
  { key: "contactName", label: "Contacto", inTemplate: true, width: 18, aliases: ["contacto", "nombre contacto", "persona de contacto"] },
  { key: "phone", label: "Telefono", inTemplate: true, width: 14, aliases: ["telefono", "celular", "movil", "telefono 1", "telefonos"] },
  { key: "email", label: "Correo", inTemplate: true, width: 24, aliases: ["correo", "email", "correo electronico", "e mail", "correo facturacion electronica"] },
  { key: "address", label: "Direccion", inTemplate: true, width: 26, aliases: ["direccion", "domicilio"] },
  { key: "municipality", label: "Municipio", inTemplate: true, width: 18, aliases: ["municipio", "ciudad", "codigo dane", "municipio dane", "codigo municipio", "codigo ciudad"] },
  { key: "isObligatedToInvoice", label: "Obligado a facturar", inTemplate: true, width: 12, aliases: ["obligado a facturar", "obligado a facturar electronicamente", "facturador electronico"] },
  { key: "incomeTaxDeclarant", label: "Declarante de renta", inTemplate: true, width: 12, aliases: ["declarante de renta", "declarante", "declara renta"] },
  { key: "simpleTaxRegime", label: "Regimen simple", inTemplate: true, width: 12, aliases: ["regimen simple", "simple"] },
  { key: "selfWithholder", label: "Autorretenedor", inTemplate: true, width: 12, aliases: ["autorretenedor"] },
  { key: "largeTaxpayer", label: "Gran contribuyente", inTemplate: true, width: 12, aliases: ["gran contribuyente"] },
  { key: "fiscalResponsibilities", label: "Responsabilidad fiscal", width: 20, aliases: ["responsabilidad fiscal", "responsabilidades fiscales", "responsabilidades", "tipo de regimen", "regimen", "tipo regimen"] },
  { key: "thirdPartyType", label: "Tipo de tercero", width: 14, aliases: ["tipo de tercero", "tipo tercero", "clasificacion", "es proveedor"] },
];

const matcher = createColumnMatcher<Field>(
  SUPPLIER_FIELDS.map((f) => f.key),
  Object.fromEntries(SUPPLIER_FIELDS.map((f) => [f.key, [normalizeHeader(f.label), ...f.aliases]])) as Record<Field, string[]>
);

const TEMPLATE_FIELDS = SUPPLIER_FIELDS.filter((f) => f.inTemplate);

export async function downloadSupplierTemplate() {
  const header = TEMPLATE_FIELDS.map((f) => (f.required ? `${f.label} *` : f.label));
  const example = ["Ferreteria El Tornillo SAS", "NIT", "900123456", "Maria Lopez", "3001234567", "ventas@eltornillo.com", "Cra 8 # 20-15", "Pereira", "Si", "Si", "No", "No", "No"];
  const example2 = ["Carlos Ramirez (motocarro)", "CC", "10123456", "", "3109876543", "", "", "Dosquebradas", "No", "No", "No", "No", "No"];
  const help = ["", "NIT, CC o CE", "Sin puntos ni DV", "", "", "", "", "Nombre o codigo DANE", "Si / No", "Si / No", "Si / No", "Si / No", "Si / No"];
  await downloadWorkbook("plantilla-proveedores.xlsx", "Proveedores", [header, example, example2, help], TEMPLATE_FIELDS.map((f) => f.width));
}

/** "Si", "x", "1", "verdadero" -> true; "No", "0" -> false; vacio -> undefined; otra cosa -> null. */
export function parseYesNo(value: unknown): boolean | null | undefined {
  const text = normalizeHeader(value);
  if (!text) return undefined;
  if (["si", "s", "x", "1", "true", "verdadero", "yes"].includes(text)) return true;
  if (["no", "n", "0", "false", "falso"].includes(text)) return false;
  return null;
}

/** Sigla, nombre o codigo DIAN del tipo de documento; vacio = se deduce del numero. */
export function parseSupplierDocumentType(value: unknown, number: string): "NIT" | "CC" | "CE" | null {
  const text = normalizeHeader(value);
  if (!text) return /^[89]\d{8}$/.test(number) ? "NIT" : "CC";
  if (text === "nit" || text === "31" || text.startsWith("31 ") || text.includes("identificacion tributaria")) return "NIT";
  if (text === "cc" || text === "13" || text.startsWith("13 ") || text.includes("ciudadania") || text === "cedula") return "CC";
  if (text === "ce" || text === "22" || text.startsWith("22 ") || text.includes("extranjeria")) return "CE";
  return null;
}

/** Codigo DANE de 5 digitos, o nombre ("Pereira", "Pereira - Risaralda", "PEREIRA (RISARALDA)"). */
export function parseMunicipality(value: unknown): string | null | undefined {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const digits = raw.replace(/\D/g, "");
  if (/^\d+$/.test(raw.replace(/[\s.]/g, "")) && digits.length >= 4 && digits.length <= 5) {
    return findDaneMunicipality(digits.padStart(5, "0"))?.code ?? null;
  }
  const [cityPart = "", ...rest] = raw.split(/[-,(/]/);
  const city = normalizeHeader(cityPart);
  const department = normalizeHeader(rest.join(" "));
  const exact = searchDaneMunicipalities(cityPart.trim(), 50).filter((m) => normalizeHeader(m.name) === city);
  if (exact.length === 1) return exact[0]!.code;
  if (exact.length > 1 && department) {
    const inDepartment = exact.find((m) => department.includes(normalizeHeader(m.department)) || normalizeHeader(m.department).includes(department));
    if (inDepartment) return inDepartment.code;
  }
  return null;
}

/** Numero de documento como se guarda: NIT sin DV ni puntos (igual que el backend), cedula solo digitos. */
export function normalizeSupplierNit(documentType: string, value: string): string {
  if (documentType === "NIT") return parseNitInput(value)?.base ?? value.replace(/\D/g, "");
  return value.replace(/[^\dA-Za-z]/g, "");
}

export interface SupplierImportRow {
  rowNumber: number;
  name: string;
  nit: string;
  documentType: string;
  input?: CreateSupplierInput;
  /** Fila de un cliente en un listado de terceros: no se importa. */
  notSupplier?: boolean;
  warnings: string[];
  errors: string[];
}

export async function readSupplierSheet(file: File): Promise<{ rows: SupplierImportRow[]; missingColumns: string[] }> {
  const sheet = await readSpreadsheet(file, matcher.isKnownHeader);
  const mapping = matcher.detectMapping(sheet.headers);
  const missingColumns: string[] = [];
  if (mapping.nit === -1) missingColumns.push("NIT o cedula");
  if (mapping.name === -1 && mapping.firstNames === -1) missingColumns.push("Nombre o razon social");
  if (missingColumns.length > 0) return { rows: [], missingColumns };

  const cell = (cells: unknown[], key: Field) => (mapping[key] === -1 ? undefined : cells[mapping[key]]);
  const text = (cells: unknown[], key: Field) => parseText(cell(cells, key));

  const rows: SupplierImportRow[] = [];
  const seen = new Set<string>();
  for (const { rowNumber, cells } of sheet.rows) {
    const rawNit = String(cell(cells, "nit") ?? "").trim();
    // La fila de ayuda de la plantilla ("Sin puntos ni DV") o un total no son proveedores.
    if (!/\d{4}/.test(rawNit.replace(/[.\s]/g, ""))) continue;
    const errors: string[] = [];
    const warnings: string[] = [];

    const name =
      text(cells, "name") ?? [text(cells, "firstNames"), text(cells, "lastNames")].filter(Boolean).join(" ").trim();
    if (!name || name.length < 2) errors.push("Falta el nombre");

    const documentType = parseSupplierDocumentType(cell(cells, "documentType"), rawNit.replace(/\D/g, ""));
    if (!documentType) errors.push(`Tipo de documento "${String(cell(cells, "documentType"))}" no reconocido (use NIT, CC o CE)`);
    const nit = normalizeSupplierNit(documentType ?? "CC", rawNit);
    if (documentType === "NIT") {
      const parsed = parseNitInput(rawNit);
      if (parsed && parsed.writtenCheckDigit !== null && parsed.writtenCheckDigit !== parsed.checkDigit)
        errors.push(`El digito de verificacion no coincide (para ${parsed.base} es ${parsed.checkDigit})`);
    }
    if (seen.has(`${documentType}:${nit}`)) errors.push("Este documento ya aparece en una fila anterior del archivo");
    seen.add(`${documentType}:${nit}`);

    const thirdPartyType = normalizeHeader(cell(cells, "thirdPartyType"));
    const notSupplier =
      thirdPartyType !== "" && (thirdPartyType === "no" || (thirdPartyType.includes("cliente") && !thirdPartyType.includes("proveedor")));

    const email = text(cells, "email");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) warnings.push(`Correo "${email}" no es valido, se deja vacio`);

    const municipalityCode = parseMunicipality(cell(cells, "municipality"));
    if (municipalityCode === null) warnings.push(`No se reconocio el municipio "${String(cell(cells, "municipality"))}", se deja vacio`);

    const flags: Record<"isObligatedToInvoice" | "incomeTaxDeclarant" | "simpleTaxRegime" | "selfWithholder" | "largeTaxpayer", boolean | undefined> = {
      isObligatedToInvoice: undefined,
      incomeTaxDeclarant: undefined,
      simpleTaxRegime: undefined,
      selfWithholder: undefined,
      largeTaxpayer: undefined,
    };
    for (const key of Object.keys(flags) as Array<keyof typeof flags>) {
      const value = parseYesNo(cell(cells, key));
      if (value === null) errors.push(`"${SUPPLIER_FIELDS.find((f) => f.key === key)!.label}" debe ser Si o No`);
      else flags[key] = value;
    }
    // Codigos del RUT en la columna de responsabilidades (Siigo y otros la exportan asi).
    const responsibilities = normalizeHeader(cell(cells, "fiscalResponsibilities"));
    if (responsibilities) {
      if (/\bo 13\b/.test(responsibilities) || responsibilities.includes("gran contribuyente")) flags.largeTaxpayer ??= true;
      if (/\bo 15\b/.test(responsibilities) || responsibilities.includes("autorretenedor")) flags.selfWithholder ??= true;
      if (/\bo 47\b/.test(responsibilities) || responsibilities.includes("simple")) flags.simpleTaxRegime ??= true;
    }

    const row: SupplierImportRow = { rowNumber, name: name ?? "", nit, documentType: documentType ?? "", notSupplier, warnings, errors };
    if (errors.length === 0) {
      row.input = {
        name: name!,
        nit,
        documentType: documentType!,
        contactName: text(cells, "contactName"),
        phone: text(cells, "phone"),
        email: email && !warnings.some((w) => w.startsWith("Correo")) ? email : undefined,
        address: text(cells, "address"),
        municipalityCode: municipalityCode ?? undefined,
        // Sin la columna: una empresa (NIT) factura electronicamente; una persona con cedula no,
        // y su compra lleva documento soporte. Declarante: igual que el formulario (si).
        isObligatedToInvoice: flags.isObligatedToInvoice ?? documentType === "NIT",
        incomeTaxDeclarant: flags.incomeTaxDeclarant ?? true,
        simpleTaxRegime: flags.simpleTaxRegime ?? false,
        selfWithholder: flags.selfWithholder ?? false,
        largeTaxpayer: flags.largeTaxpayer ?? false,
      };
    }
    rows.push(row);
  }
  return { rows, missingColumns: [] };
}
