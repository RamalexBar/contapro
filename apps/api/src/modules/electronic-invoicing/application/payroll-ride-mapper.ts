import type { ElectronicPayrollWithXml } from "../domain/electronic-payroll.repository";
import type { PayrollPdfData, PayrollPdfLine } from "../../../shared/pdf/payroll-pdf-renderer";
import { payrollItemsToPdfLines, type PayrollItemLike } from "../../../shared/pdf/payroll-concepts";
import { buildQrPayload, decodeLogoDataUrl, type RideCompanyInfo } from "./ride-data-mapper";
import { extractPayrollDocument } from "./xml-document-extractor";
import { findDaneMunicipality } from "@erp/shared-utils";

/**
 * Representacion grafica de la nomina electronica con el formato de nomina (igual a la factura, ver
 * shared/pdf/payroll-pdf-renderer.ts). Los renglones salen de lo que se envio al proveedor tecnologico
 * (providerRequest: todos los conceptos con dias y horas); sin eso (documentos viejos o emision
 * directa) se usa el XML guardado, que solo trae los conceptos basicos.
 */
interface ProviderPayrollRequest {
  year?: number;
  month?: number;
  paymentDates?: string[];
  payment?: { method?: string; bankName?: string | null; accountNumber?: string | null };
  worker?: {
    documentType?: string;
    documentNumber?: string;
    firstName?: string;
    otherNames?: string | null;
    firstSurname?: string;
    secondSurname?: string | null;
    contractTypeCode?: string;
    salary?: number;
    daysWorked?: number;
    entryDate?: string;
    workerTypeCode?: string;
    integralSalary?: boolean;
    address?: string | null;
    municipalityCode?: string | null;
  };
  items?: PayrollItemLike[];
  netPay?: number;
}

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
/** Tipos de contrato DIAN (tabla 5.5.6 del anexo de nomina). */
const DIAN_CONTRACTS: Record<string, string> = {
  "1": "Término fijo",
  "2": "Término indefinido",
  "3": "Obra o labor",
  "4": "Aprendizaje",
  "5": "Prácticas o pasantías",
};
const PAYMENT_METHODS: Record<string, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", CHECK: "Cheque" };
/** Tipos de trabajador DIAN (tabla 5.5.3) mas comunes. */
const WORKER_TYPES: Record<string, string> = {
  "01": "Dependiente",
  "02": "Servicio doméstico",
  "04": "Madre comunitaria",
  "12": "Aprendiz SENA (lectiva)",
  "19": "Aprendiz SENA (productiva)",
  "23": "Practicante",
};
/** «27/07/2026 - 09:47 a. m.» en hora de Colombia, como Siigo. */
const bogotaDateTime = (d: Date) =>
  `${dmy(new Date(d.getTime() - 5 * 3_600_000).toISOString())} - ${d.toLocaleTimeString("es-CO", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", hour12: true })}`;
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
function municipalityName(code: string | null | undefined): string | undefined {
  const m = findDaneMunicipality(code ?? null);
  return m ? `${m.name} - ${m.department}` : undefined;
}
/** Dias calendario desde el ingreso hasta el fin del periodo (ambos incluidos): el «TiempoLaborado» que
 * reporta la DIAN (Siigo DNE123: ingreso 08/11/2025, fin 30/06/2026 -> 235). */
function daysSince(start: Date, end: Date): number {
  return Math.round((Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())) / 86_400_000) + 1;
}

function parseRequest(raw: string | null): ProviderPayrollRequest | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ProviderPayrollRequest;
    return Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

function status(doc: ElectronicPayrollWithXml): { label: string; color: string } {
  if (doc.adjustmentNumber) return { label: `Eliminada ante la DIAN (${doc.adjustmentNumber})`, color: "#b91c1c" };
  if (doc.status === "ACCEPTED") return { label: "Validada por la DIAN", color: "#15803d" };
  if (doc.status === "REJECTED") return { label: "Rechazada por la DIAN", color: "#b91c1c" };
  return { label: "Pendiente de validación DIAN", color: "#b45309" };
}

export function mapPayrollToPayrollPdfData(
  doc: ElectronicPayrollWithXml,
  company: RideCompanyInfo & { nit?: string; legalName?: string }
): PayrollPdfData {
  const parsed = extractPayrollDocument(doc.xmlContent);
  // Lo emitido por Factus no siempre trae el empleador en el XML guardado: se completa con la empresa.
  const employerNit = parsed.employer.nit || company.nit || "";
  const employerName = parsed.employer.legalName || company.legalName || company.name || "";
  const request = parseRequest(doc.providerRequest);

  let earnings: PayrollPdfLine[];
  let deductions: PayrollPdfLine[];
  if (request?.items) {
    ({ earnings, deductions } = payrollItemsToPdfLines(request.items));
  } else {
    earnings = parsed.earnings.map((l) => ({ label: l.description, amount: Number(l.total) })).filter((l) => l.amount > 0);
    deductions = parsed.deductions.map((l) => ({ label: l.description, amount: Number(l.total) })).filter((l) => l.amount > 0);
  }
  const sum = (lines: PayrollPdfLine[]) => Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  const grossTotal = parsed.grossTotal !== undefined ? Number(parsed.grossTotal) : sum(earnings);
  const totalDeductions = parsed.totalDeductions !== undefined ? Number(parsed.totalDeductions) : sum(deductions);
  const netPay = parsed.netPay !== undefined ? Number(parsed.netPay) : (request?.netPay ?? grossTotal - totalDeductions);

  // Periodo: el mes reportado (la nomina electronica es mensual).
  const issue = doc.issueDate;
  const year = request?.year ?? issue.getUTCFullYear();
  const month = request?.month ?? issue.getUTCMonth() + 1;
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 0));
  const paymentDate = request?.paymentDates?.[0] ? new Date(request.paymentDates[0]) : to;

  const w = request?.worker;
  const fullName = w
    ? [w.firstName, w.otherNames, w.firstSurname, w.secondSurname].filter(Boolean).join(" ")
    : parsed.employee.fullName || doc.employeeName;
  const pay = request?.payment;
  const payment = pay?.method
    ? [PAYMENT_METHODS[pay.method] ?? pay.method, pay.bankName, pay.accountNumber].filter(Boolean).join(" - ")
    : undefined;
  const parsedEnvironment = parsed.environment;

  return {
    title: "NÓMINA ELECTRÓNICA (DOCUMENTO SOPORTE DE PAGO DE NÓMINA)",
    number: doc.fullNumber,
    status: status(doc),
    testEnvironment: parsedEnvironment === "HABILITACION",
    employer: {
      legalName: employerName,
      tradeName: company.name && company.name !== employerName ? company.name : undefined,
      nit: employerNit,
      address: company.address ?? undefined,
      city: [company.municipality, company.department].filter(Boolean).join(" - ") || undefined,
      phone: company.phone ?? undefined,
      email: company.email ?? undefined,
      logo: decodeLogoDataUrl(company.logoUrl),
    },
    employee: {
      fullName,
      document: `${w?.documentType ?? parsed.employee.documentType} ${w?.documentNumber ?? parsed.employee.documentNumber}`,
      position: doc.employeePosition ?? undefined,
      contract: w?.contractTypeCode ? DIAN_CONTRACTS[w.contractTypeCode] : undefined,
      baseSalary: w?.salary,
      payment,
      extraRows: [
        ...(w?.workerTypeCode ? [["Tipo", WORKER_TYPES[w.workerTypeCode] ?? w.workerTypeCode] as [string, string]] : []),
        ...(w?.integralSalary !== undefined ? [["Salario integral", w.integralSalary ? "Sí" : "No"] as [string, string]] : []),
        ...(w?.address ? [["Lugar de trabajo", [w.address, municipalityName(w.municipalityCode)].filter(Boolean).join(", ")] as [string, string]] : []),
      ],
    },
    period: {
      label: `${MONTHS[month - 1]} de ${year}`,
      from,
      to,
      paymentDate,
      days: w?.daysWorked !== undefined ? String(w.daysWorked) : undefined,
      extraRows: [
        ...(w?.entryDate ? [["Ingreso", dmy(w.entryDate)] as [string, string], ["Tiempo laborado", `${daysSince(new Date(w.entryDate), to)} días`] as [string, string]] : []),
        ["Generación", bogotaDateTime(doc.issueDate)],
      ],
    },
    earnings,
    deductions,
    grossTotal,
    totalDeductions,
    netPay,
    qrPayload: buildQrPayload(doc.fullNumber, doc.issueDate, employerNit, netPay.toFixed(2), doc.cune),
    uniqueCode: { label: "CUNE", value: doc.cune },
    footerNotes: [
      "Representación gráfica del documento soporte de pago de nómina electrónica. Puede verificar su validez con el CUNE en catalogo-vpfe.dian.gov.co.",
    ],
  };
}
