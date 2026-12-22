import type { PayrollPdfLine } from "./payroll-pdf-renderer";

/**
 * Renglones de nomina (PayrollItem: conceptCode/quantity/rate/amount) tal como se leen en el
 * desprendible y en la representacion grafica de la nomina electronica. Los aportes y provisiones del
 * empleador (salud/pension empresa, ARL, caja, cesantias causadas...) no van: no son del trabajador.
 */
const EARNINGS: Record<string, { label: string; unit?: "d" | "h" }> = {
  SALARY: { label: "Sueldo", unit: "d" },
  VACATION_PAY: { label: "Vacaciones disfrutadas", unit: "d" },
  VACATION_COMPENSATION: { label: "Vacaciones compensadas en dinero", unit: "d" },
  SICK_LEAVE_EMPLOYER: { label: "Incapacidad (a cargo del empleador)", unit: "d" },
  SICK_LEAVE_EPS: { label: "Incapacidad (a cargo de la EPS)", unit: "d" },
  WORK_INJURY_ARL: { label: "Incapacidad laboral (ARL)", unit: "d" },
  MATERNITY_LEAVE: { label: "Licencia de maternidad", unit: "d" },
  PATERNITY_LEAVE: { label: "Licencia de paternidad", unit: "d" },
  TRANSPORT_ALLOWANCE: { label: "Auxilio de transporte", unit: "d" },
  OVERTIME_DAY: { label: "Horas extra diurnas", unit: "h" },
  OVERTIME_NIGHT: { label: "Horas extra nocturnas", unit: "h" },
  NIGHT_SURCHARGE: { label: "Recargo nocturno", unit: "h" },
  SUNDAY_SURCHARGE: { label: "Recargo dominical y festivo", unit: "h" },
  COMMISSION: { label: "Comisiones" },
  NON_SALARY_BONUS: { label: "Bonificación no salarial" },
  SERVICE_BONUS_PAYMENT: { label: "Prima de servicios", unit: "d" },
  SEVERANCE_PAYMENT: { label: "Cesantías", unit: "d" },
  SEVERANCE_INTEREST_PAYMENT: { label: "Intereses sobre cesantías", unit: "d" },
};

const DEDUCTIONS: Record<string, { label: string; percent?: boolean }> = {
  HEALTH_EMPLOYEE: { label: "Salud", percent: true },
  PENSION_EMPLOYEE: { label: "Pensión", percent: true },
  SOLIDARITY_FUND: { label: "Fondo de solidaridad pensional", percent: true },
  WITHHOLDING_TAX: { label: "Retención en la fuente" },
  LOAN_DEDUCTION: { label: "Libranza / otras deducciones" },
  GARNISHMENT: { label: "Embargo judicial" },
};

export interface PayrollItemLike {
  conceptCode: string;
  quantity?: number | null;
  rate?: number | null;
  amount: number;
}

const num = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 2 });

export function payrollItemsToPdfLines(items: PayrollItemLike[]): { earnings: PayrollPdfLine[]; deductions: PayrollPdfLine[] } {
  const earnings: PayrollPdfLine[] = [];
  const deductions: PayrollPdfLine[] = [];
  const order = Object.keys(EARNINGS);
  const sorted = [...items].sort((a, b) => order.indexOf(a.conceptCode) - order.indexOf(b.conceptCode));
  for (const item of sorted) {
    const amount = Number(item.amount);
    if (!(amount > 0)) continue;
    const earning = EARNINGS[item.conceptCode];
    if (earning) {
      const q = item.quantity != null ? Number(item.quantity) : 0;
      earnings.push({ label: earning.label, quantity: earning.unit && q > 0 ? `${num(q)} ${earning.unit}` : undefined, amount });
      continue;
    }
    const deduction = DEDUCTIONS[item.conceptCode];
    if (deduction) {
      const rate = item.rate != null ? Number(item.rate) : 0;
      deductions.push({ label: deduction.percent && rate > 0 ? `${deduction.label} (${num(rate)}%)` : deduction.label, amount });
    }
  }
  return { earnings, deductions };
}

export const CONTRACT_LABELS: Record<string, string> = {
  INDEFINITE: "Término indefinido",
  FIXED_TERM: "Término fijo",
  SERVICE: "Obra o labor",
  LEARNING: "Aprendizaje",
};
