import { MONTH_NAMES } from "../components/ElectronicPayrollDocumentsCard";
import type { PayrollRecord } from "../api/payroll.api";

/** Nombre como en Siigo: "JUNIO 2026", y la quincena si aplica. */
export function payrollName(p: PayrollRecord): string {
  const base = `${MONTH_NAMES[p.month - 1]!.toUpperCase()} ${p.year}`;
  if (p.periodType === "MONTHLY" || p.entryMode === "PAID_ENTRY") return base;
  const days = (Date.parse(p.endDate) - Date.parse(p.startDate)) / 86_400_000;
  if (days > 16) return base;
  return `${base} - ${Number(p.startDate.slice(8, 10)) <= 15 ? "1a" : "2a"} quincena`;
}

export const PAYROLL_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Borrador",
  CALCULATED: "Calculada",
  APPROVED: "Aprobada",
  PAID: "Pagada",
};

/** Devengos del empleado, en el orden del desprendible. */
export const EARNING_LABELS: Record<string, string> = {
  SALARY: "Sueldo",
  TRANSPORT_ALLOWANCE: "Auxilio de transporte",
  OVERTIME_DAY: "Horas extra diurnas",
  OVERTIME_NIGHT: "Horas extra nocturnas",
  NIGHT_SURCHARGE: "Recargo nocturno",
  SUNDAY_SURCHARGE: "Recargo dominical y festivo",
  COMMISSION: "Comisiones",
  NON_SALARY_BONUS: "Bonificación no salarial",
  VACATION_PAY: "Vacaciones disfrutadas",
  SICK_LEAVE_EMPLOYER: "Incapacidad (a cargo de la empresa)",
  SICK_LEAVE_EPS: "Incapacidad (a cargo de la EPS)",
  WORK_INJURY_ARL: "Incapacidad laboral (ARL)",
  MATERNITY_LEAVE: "Licencia de maternidad",
  PATERNITY_LEAVE: "Licencia de paternidad",
};

/** Deducciones del empleado. */
export const DEDUCTION_LABELS: Record<string, string> = {
  HEALTH_EMPLOYEE: "Salud",
  PENSION_EMPLOYEE: "Pensión",
  SOLIDARITY_FUND: "Fondo de solidaridad pensional",
  WITHHOLDING_TAX: "Retención en la fuente",
  LOAN_DEDUCTION: "Libranza / otras deducciones",
  GARNISHMENT: "Embargo",
};

export const HOUR_KIND_LABELS: Record<string, string> = {
  OVERTIME_DAY: "Hora extra diurna (25%)",
  OVERTIME_NIGHT: "Hora extra nocturna (75%)",
  NIGHT_SURCHARGE: "Recargo nocturno (35%)",
  SUNDAY: "Dominical o festivo diurno",
  SUNDAY_NIGHT: "Dominical o festivo nocturno",
  SUNDAY_OVERTIME_DAY: "Hora extra dominical diurna",
  SUNDAY_OVERTIME_NIGHT: "Hora extra dominical nocturna",
};
