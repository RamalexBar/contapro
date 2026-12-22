import type { PayrollParameterRecord } from "../api/payroll.api";
import type { PaidField, PaidValues } from "./paid-payroll-fields";

// Mismo calendario legal que payroll-calculator.ts del API (Ley 2466 de 2025 y Ley 2101 de 2021).
const SUNDAY_SCHEDULE = [
  { since: Date.UTC(2027, 6, 1, 5), percent: 100 },
  { since: Date.UTC(2026, 6, 1, 5), percent: 90 },
  { since: Date.UTC(2025, 6, 1, 5), percent: 80 },
];
const DIVISOR_SCHEDULE = [
  { since: Date.UTC(2026, 6, 15, 5), divisor: 210 },
  { since: Date.UTC(2025, 6, 15, 5), divisor: 220 },
  { since: Date.UTC(2024, 6, 15, 5), divisor: 230 },
  { since: Date.UTC(2023, 6, 15, 5), divisor: 235 },
];

function solidarityPercent(ibcInMinimumWages: number): number {
  if (ibcInMinimumWages < 4) return 0;
  if (ibcInMinimumWages < 16) return 1;
  if (ibcInMinimumWages < 20) return 1 + 0.2 * (Math.floor(ibcInMinimumWages) - 15);
  return 2;
}

/** Campos que, al cambiar, recalculan los automaticos. */
export const AUTOFILL_TRIGGERS: PaidField[] = [
  "daysWorked", "salary", "overtimeDayHours", "overtimeNightHours", "nightSurchargeHours", "sundayHours", "commission", "vacationPay", "sickLeave",
];

const num = (v: string | undefined) => Number(String(v ?? "").replace(/[^\d.-]/g, "")) || 0;
const peso = (n: number) => (n > 0 ? String(Math.round(n)) : "");

/**
 * «Nomina ya pagada»: con el salario y los dias (y las horas, si hay) llena lo que la ley fija:
 * auxilio de transporte, valor de horas extra y recargos, salud, pension y fondo de solidaridad.
 * Se puede corregir cualquier valor a mano despues.
 */
export function autoFillPaidValues(v: PaidValues, p: PayrollParameterRecord, periodEnd: Date): PaidValues {
  const days = num(v.daysWorked) || 30;
  const salary = num(v.salary);
  if (salary <= 0) return v;
  const monthly = (salary * 30) / days;
  const t = periodEnd.getTime();
  const divisor = Math.min(p.monthlyHoursDivisor, DIVISOR_SCHEDULE.find((s) => t >= s.since)?.divisor ?? p.monthlyHoursDivisor);
  const sundayPct = Math.max(p.sundayHolidaySurchargePercent, SUNDAY_SCHEDULE.find((s) => t >= s.since)?.percent ?? 0);
  const hourly = monthly / divisor;

  const overtimeDay = num(v.overtimeDayHours) * hourly * (1 + p.overtimeDayPercent / 100);
  const overtimeNight = num(v.overtimeNightHours) * hourly * (1 + p.overtimeNightPercent / 100);
  const nightSurcharge = num(v.nightSurchargeHours) * hourly * (p.nightSurchargePercent / 100);
  const sunday = num(v.sundayHours) * hourly * (sundayPct / 100);
  const transport = monthly <= 2 * p.minimumWage ? (p.transportAllowance * days) / 30 : 0;

  const ibc = salary + overtimeDay + overtimeNight + nightSurcharge + sunday + num(v.commission) + num(v.vacationPay) + num(v.sickLeave);
  return {
    ...v,
    transportAllowance: peso(transport),
    overtimeDay: v.overtimeDayHours ? peso(overtimeDay) : v.overtimeDay,
    overtimeNight: v.overtimeNightHours ? peso(overtimeNight) : v.overtimeNight,
    nightSurcharge: v.nightSurchargeHours ? peso(nightSurcharge) : v.nightSurcharge,
    sundaySurcharge: v.sundayHours ? peso(sunday) : v.sundaySurcharge,
    health: peso((ibc * p.healthEmployeePercent) / 100),
    pension: peso((ibc * p.pensionEmployeePercent) / 100),
    solidarityFund: peso((ibc * solidarityPercent((ibc * 30) / days / p.minimumWage)) / 100),
  };
}
