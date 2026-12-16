import { downloadWorkbook } from "../../../lib/spreadsheet";
import type { EmployeeRecord } from "../../employees/api/employee.api";
import type { PayrollWithDetails } from "../api/payroll.api";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/**
 * Archivo de pagos de nomina (Excel) para el pago masivo en el portal del banco: una fila por
 * empleado con documento, nombre, banco, cuenta y neto a pagar. No es el formato propio de ningun
 * banco (cada uno tiene el suyo) -- son los datos que todos piden, listos para subir o copiar a la
 * plantilla del banco. Los empleados sin cuenta registrada no entran y se avisan.
 */
export async function downloadPayrollBankFile(
  payroll: PayrollWithDetails,
  employees: Map<string, EmployeeRecord>
): Promise<{ rows: number; total: number; missing: string[] }> {
  const rows: unknown[][] = [["Tipo documento", "Numero documento", "Nombre", "Banco", "Numero de cuenta", "Valor a pagar", "Correo", "Referencia"]];
  const missing: string[] = [];
  const reference = `Nomina ${MONTHS[payroll.month - 1]} ${payroll.year}`;
  let total = 0;

  for (const detail of payroll.details) {
    if (detail.netPay <= 0) continue;
    const e = employees.get(detail.employeeId);
    const name = e ? `${e.firstName} ${e.lastName}`.trim() : detail.employeeId;
    if (!e?.bankAccountNumber) {
      missing.push(name);
      continue;
    }
    rows.push([e.documentType, e.documentNumber, name, e.bankName ?? "", e.bankAccountNumber, detail.netPay, e.email ?? "", reference]);
    total += detail.netPay;
  }
  if (rows.length === 1) {
    throw new Error("Ningun empleado de esta nomina tiene cuenta bancaria registrada: completela en Empleados (banco y numero de cuenta).");
  }
  rows.push([], ["", "", "TOTAL", "", "", Math.round(total * 100) / 100]);
  await downloadWorkbook(`pagos-nomina-${payroll.year}-${String(payroll.month).padStart(2, "0")}.xlsx`, "Pagos", rows, [14, 16, 32, 18, 20, 14, 28, 24]);
  return { rows: rows.length - 3, total, missing };
}
