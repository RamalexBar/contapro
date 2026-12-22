import type { PayslipPdfData } from "../application/payslip-data-mapper";
import { CONTRACT_LABELS } from "../../../shared/pdf/payroll-concepts";
import { renderPayrollPdf } from "../../../shared/pdf/payroll-pdf-renderer";

/**
 * Desprendible de pago (comprobante de nomina para el empleado). Desde 2026-12-22 usa el mismo
 * formato de la factura electronica (shared/pdf/payroll-pdf-renderer.ts): logo y datos de la empresa,
 * recuadros de trabajador y periodo, devengados y deducciones lado a lado, neto en letras y firmas.
 * NO es la representacion grafica de la nomina electronica DIAN (esa sale de electronic-invoicing con
 * el mismo formato, mas el CUNE y el QR).
 */
export async function renderPayslipPdf(data: PayslipPdfData): Promise<Buffer> {
  const days =
    data.workedDays !== data.daysWorked
      ? `${data.daysWorked} liquidados · ${data.workedDays} trabajados`
      : `${data.daysWorked}`;
  return renderPayrollPdf({
    title: "COMPROBANTE DE PAGO DE NÓMINA",
    number: data.periodLabel || "Nómina",
    employer: {
      legalName: data.company.legalName || data.company.name,
      tradeName: data.company.legalName && data.company.name !== data.company.legalName ? data.company.name : undefined,
      nit: data.company.nit,
      address: data.company.address,
      city: data.company.city,
      phone: data.company.phone,
      email: data.company.email,
      logo: data.company.logo,
    },
    employee: {
      fullName: data.employee.fullName,
      document: `${data.employee.documentType} ${data.employee.documentNumber}`,
      position: data.employee.position,
      contract: CONTRACT_LABELS[data.employee.contractType] ?? data.employee.contractType,
      baseSalary: data.employee.baseSalary,
      payment: data.employee.payment,
    },
    period: {
      label: data.periodLabel,
      from: data.periodStart,
      to: data.periodEnd,
      paymentDate: data.paymentDate,
      days,
      extraRows: data.employee.hireDate
        ? [["Ingreso", `${data.employee.hireDate.toISOString().slice(8, 10)}/${data.employee.hireDate.toISOString().slice(5, 7)}/${data.employee.hireDate.toISOString().slice(0, 4)}`]]
        : [],
    },
    novelties: data.noveltiesLabel || undefined,
    earnings: data.earnings,
    deductions: data.deductions,
    grossTotal: data.grossTotal,
    totalDeductions: data.totalDeductions,
    netPay: data.netPay,
    signatures: true,
    footerNotes: [
      `Generado el ${data.generatedAt.toISOString().slice(8, 10)}/${data.generatedAt.toISOString().slice(5, 7)}/${data.generatedAt.toISOString().slice(0, 4)} con Contapro. ` +
        "Comprobante interno de pago de nómina para el trabajador; el soporte ante la DIAN es la nómina electrónica del mes.",
    ],
  });
}
