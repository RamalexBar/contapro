import { round2 } from "@erp/shared-utils";
import type { PayrollWithDetails } from "../domain/payroll.repository";

/** Una nomina en estos estados ya no cambia: se puede reportar a la DIAN. */
const CLOSED_STATUSES = new Set(["APPROVED", "PAID"]);
const DAY_MS = 86_400_000;

export interface MonthlyElectronicPayroll {
  employeeId: string;
  /** Detalle al que queda ligado el documento: el de la ultima nomina del mes del empleado. */
  payrollDetailId: string;
  periodicity: "MONTHLY" | "BIWEEKLY";
  periodStart: Date;
  periodEnd: Date;
  paymentDates: Date[];
  daysWorked: number;
  grossTotal: number;
  totalDeductions: number;
  netPay: number;
  items: Array<{ conceptCode: string; quantity: number | null; rate: number | null; amount: number }>;
}

function isLastDayOfMonth(date: Date): boolean {
  return new Date(date.getTime() + DAY_MS).getUTCDate() === 1;
}

/**
 * La nomina electronica se transmite una vez al mes por empleado (Res. DIAN 000013 de 2021). Devuelve
 * null si el mes todavia no esta completo: falta la nomina que llega al ultimo dia del mes, o alguna
 * nomina del mes sigue sin aprobar. Si esta completo, suma por empleado todas las nominas aprobadas
 * del mes (las dos quincenas, o las de varias sucursales).
 */
export function buildMonthlyElectronicPayrolls(year: number, month: number, payrolls: PayrollWithDetails[]): MonthlyElectronicPayroll[] | null {
  if (payrolls.length === 0) return null;
  if (payrolls.some((p) => !CLOSED_STATUSES.has(p.status))) return null;
  if (!payrolls.some((p) => isLastDayOfMonth(p.endDate))) return null;

  const periodStart = new Date(Date.UTC(year, month - 1, 1));
  const periodEnd = new Date(Date.UTC(year, month, 0));
  const byEmployee = new Map<string, MonthlyElectronicPayroll>();
  const sorted = [...payrolls].sort((a, b) => a.endDate.getTime() - b.endDate.getTime());

  for (const payroll of sorted) {
    for (const detail of payroll.details) {
      let acc = byEmployee.get(detail.employeeId);
      if (!acc) {
        acc = {
          employeeId: detail.employeeId,
          payrollDetailId: detail.id,
          periodicity: "MONTHLY",
          periodStart,
          periodEnd,
          paymentDates: [],
          daysWorked: 0,
          grossTotal: 0,
          totalDeductions: 0,
          netPay: 0,
          items: [],
        };
        byEmployee.set(detail.employeeId, acc);
      }
      acc.payrollDetailId = detail.id;
      if (payroll.periodType === "BIWEEKLY") acc.periodicity = "BIWEEKLY";
      acc.paymentDates.push(payroll.endDate);
      acc.grossTotal = round2(acc.grossTotal + detail.grossTotal);
      acc.totalDeductions = round2(acc.totalDeductions + detail.totalDeductions);
      acc.netPay = round2(acc.netPay + detail.netPay);
      for (const item of detail.items) {
        if (item.conceptCode === "SALARY") acc.daysWorked = round2(acc.daysWorked + (item.quantity ?? 0));
        const existing = acc.items.find((i) => i.conceptCode === item.conceptCode);
        if (existing) {
          existing.amount = round2(existing.amount + item.amount);
          existing.quantity = existing.quantity === null && item.quantity === null ? null : round2((existing.quantity ?? 0) + (item.quantity ?? 0));
          existing.rate = existing.rate ?? item.rate;
        } else {
          acc.items.push({ conceptCode: item.conceptCode, quantity: item.quantity, rate: item.rate, amount: item.amount });
        }
      }
    }
  }
  return [...byEmployee.values()];
}

/** Liquidacion de prestaciones pagada en el mes (BenefitSettlementRecord, solo lo que hace falta aqui). */
export interface PaidBenefitSettlement {
  employeeId: string;
  withholding: number;
  lines: Array<{ concept: string; days: number; amount: number }>;
}

/** Concepto de la liquidacion -> concepto de la nomina electronica (ver buildPayrollPayload). */
const BENEFIT_ITEM_CODE: Record<string, string> = {
  SERVICE_BONUS: "SERVICE_BONUS_PAYMENT",
  SEVERANCE: "SEVERANCE_PAYMENT",
  SEVERANCE_INTEREST: "SEVERANCE_INTEREST_PAYMENT",
  VACATION: "VACATION_COMPENSATION",
};

/**
 * La nomina mensual solo PROVISIONA prima y cesantias; se pagan aparte (SettleBenefitsUseCase). La DIAN
 * pide reportarlas en la nomina electronica del mes en que se pagan: se suman al documento del empleado
 * ese mes. Las cesantias consignadas al fondo tambien se reportan (son devengo del trabajador), por eso el
 * neto suma el bruto de la liquidacion menos su retencion, no el neto que se le entrego en mano.
 * La indemnizacion (retiro sin justa causa) todavia no se reporta: ver README del modulo payroll.
 */
export function addBenefitSettlements(monthly: MonthlyElectronicPayroll[], settlements: PaidBenefitSettlement[]): MonthlyElectronicPayroll[] {
  for (const settlement of settlements) {
    const acc = monthly.find((m) => m.employeeId === settlement.employeeId);
    if (!acc) continue;
    let gross = 0;
    for (const line of settlement.lines) {
      const code = BENEFIT_ITEM_CODE[line.concept];
      if (!code || line.amount <= 0) continue;
      gross = round2(gross + line.amount);
      const existing = acc.items.find((i) => i.conceptCode === code);
      if (existing) {
        existing.amount = round2(existing.amount + line.amount);
        existing.quantity = round2((existing.quantity ?? 0) + line.days);
      } else {
        acc.items.push({ conceptCode: code, quantity: line.days, rate: code === "SEVERANCE_INTEREST_PAYMENT" ? 12 : null, amount: round2(line.amount) });
      }
    }
    if (gross === 0) continue;
    if (settlement.withholding > 0) {
      const tax = acc.items.find((i) => i.conceptCode === "WITHHOLDING_TAX");
      if (tax) tax.amount = round2(tax.amount + settlement.withholding);
      else acc.items.push({ conceptCode: "WITHHOLDING_TAX", quantity: null, rate: null, amount: round2(settlement.withholding) });
    }
    acc.grossTotal = round2(acc.grossTotal + gross);
    acc.totalDeductions = round2(acc.totalDeductions + settlement.withholding);
    acc.netPay = round2(acc.netPay + gross - settlement.withholding);
  }
  return monthly;
}
