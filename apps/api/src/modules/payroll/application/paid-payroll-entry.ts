import { round2 } from "@erp/shared-utils";
import { ValidationError } from "../../../shared/errors/app-error";
import type { EmployeeCalculationResult, PayrollItemCalc } from "../domain/payroll.repository";
import { legalMonthlyHoursDivisor } from "./payroll-calculator";

/**
 * "Nomina ya pagada": lo que se le pago a un empleado en un mes, tal como lo liquido la empresa
 * (en Excel, en otro programa...). Sirve para transmitir la nomina electronica de meses atrasados
 * sin recalcularla: lo que se reporta a la DIAN tiene que ser exactamente lo que se pago.
 * Valores en pesos; horas y dias en unidades. Todo opcional menos dias y salario.
 */
export interface PaidPayrollRow {
  employeeId: string;
  daysWorked: number;
  salary: number;
  transportAllowance?: number;
  overtimeDayHours?: number;
  overtimeDay?: number;
  overtimeNightHours?: number;
  overtimeNight?: number;
  nightSurchargeHours?: number;
  nightSurcharge?: number;
  sundayHours?: number;
  sundaySurcharge?: number;
  commission?: number;
  nonSalaryBonus?: number;
  vacationDays?: number;
  vacationPay?: number;
  sickLeaveDays?: number;
  sickLeave?: number;
  serviceBonusDays?: number;
  serviceBonus?: number;
  severance?: number;
  severanceInterest?: number;
  health: number;
  pension: number;
  solidarityFund?: number;
  withholdingTax?: number;
  loanDeduction?: number;
  otherDeductions?: number;
  /** Neto que de verdad se le pago: si se da, tiene que cuadrar con devengos - deducciones. */
  netPaid?: number;
}

export interface PaidPayrollEmployee {
  id: string;
  firstName: string;
  lastName: string;
  baseSalary: number;
}

const v = (n: number | undefined) => round2(n ?? 0);

/** Horas extra y recargos: cantidad y valor van juntos (Factus necesita las dos). */
const HOUR_FIELDS = [
  { hours: "overtimeDayHours", amount: "overtimeDay", code: "OVERTIME_DAY", label: "horas extra diurnas" },
  { hours: "overtimeNightHours", amount: "overtimeNight", code: "OVERTIME_NIGHT", label: "horas extra nocturnas" },
  { hours: "nightSurchargeHours", amount: "nightSurcharge", code: "NIGHT_SURCHARGE", label: "recargo nocturno" },
  { hours: "sundayHours", amount: "sundaySurcharge", code: "SUNDAY_SURCHARGE", label: "recargo dominical/festivo" },
] as const;

const DAY_FIELDS = [
  { days: "vacationDays", amount: "vacationPay", code: "VACATION_PAY", label: "vacaciones" },
  { days: "sickLeaveDays", amount: "sickLeave", code: "SICK_LEAVE_EPS", label: "incapacidad" },
  { days: "serviceBonusDays", amount: "serviceBonus", code: "SERVICE_BONUS_PAYMENT", label: "prima" },
] as const;

/**
 * Convierte la fila en el mismo resultado que produce payroll-calculator.ts (items con los conceptos
 * que entiende la nomina electronica + el resumen del desprendible), para reusar todo lo demas.
 * La hora ordinaria sale del salario del empleado y el divisor legal del mes; con ella se guardan
 * los porcentajes de extras y recargos (ver hourPercentage en factus-invoicing-client.ts).
 */
export function buildPaidPayrollResult(employee: PaidPayrollEmployee, row: PaidPayrollRow, periodStart: Date, periodEnd: Date): EmployeeCalculationResult {
  const who = `${employee.firstName} ${employee.lastName}`;
  const fail = (msg: string): never => {
    throw new ValidationError(`${who}: ${msg}`);
  };
  const numbers = Object.entries(row).filter(([k]) => k !== "employeeId");
  for (const [key, value] of numbers) {
    if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) fail(`el valor de ${key} no puede ser negativo`);
  }
  if (row.daysWorked > 30) fail("los dias trabajados no pueden pasar de 30");
  if (row.salary > 0 && row.daysWorked <= 0) fail("si hay salario, escriba los dias trabajados");

  const items: PayrollItemCalc[] = [];
  const add = (conceptCode: string, amount: number, quantity?: number, rate?: number) => {
    if (amount > 0 || (conceptCode === "SALARY" && quantity)) items.push({ conceptCode, amount: round2(amount), quantity, rate });
  };

  add("SALARY", v(row.salary), row.daysWorked);
  add("TRANSPORT_ALLOWANCE", v(row.transportAllowance), row.daysWorked);

  const hourValue = employee.baseSalary > 0 ? employee.baseSalary / legalMonthlyHoursDivisor(periodEnd, 240) : 0;
  for (const f of HOUR_FIELDS) {
    const hours = v(row[f.hours]);
    const amount = v(row[f.amount]);
    if (amount > 0 && hours <= 0) fail(`escriba cuantas horas de ${f.label} se pagaron`);
    if (hours > 0 && amount <= 0) fail(`escriba el valor pagado de ${f.label}`);
    if (amount <= 0) continue;
    // Dominical: se guarda el % directo; extras y nocturno: el valor de la hora ordinaria.
    const rate = f.code === "SUNDAY_SURCHARGE" ? (hourValue > 0 ? round2((amount / (hours * hourValue)) * 100) : 0) : round2(hourValue);
    add(f.code, amount, hours, rate);
  }

  for (const f of DAY_FIELDS) {
    const days = v(row[f.days]);
    const amount = v(row[f.amount]);
    if (amount > 0 && days <= 0) fail(`escriba los dias de ${f.label}`);
    if (amount > 0) add(f.code, amount, days);
  }

  add("COMMISSION", v(row.commission));
  add("NON_SALARY_BONUS", v(row.nonSalaryBonus));
  add("SEVERANCE_PAYMENT", v(row.severance));
  add("SEVERANCE_INTEREST_PAYMENT", v(row.severanceInterest), undefined, 12);

  const deductionItems: PayrollItemCalc[] = [
    { conceptCode: "HEALTH_EMPLOYEE", amount: v(row.health), rate: 4 },
    { conceptCode: "PENSION_EMPLOYEE", amount: v(row.pension), rate: 4 },
    { conceptCode: "SOLIDARITY_FUND", amount: v(row.solidarityFund), rate: 1 },
    { conceptCode: "WITHHOLDING_TAX", amount: v(row.withholdingTax) },
    { conceptCode: "LOAN_DEDUCTION", amount: v(row.loanDeduction) },
    { conceptCode: "GARNISHMENT", amount: v(row.otherDeductions) },
  ].filter((d) => d.amount > 0 || d.conceptCode === "HEALTH_EMPLOYEE" || d.conceptCode === "PENSION_EMPLOYEE");

  const grossTotal = round2(items.reduce((s, i) => s + i.amount, 0));
  const totalDeductions = round2(deductionItems.reduce((s, i) => s + i.amount, 0));
  const netPay = round2(grossTotal - totalDeductions);
  if (grossTotal <= 0) fail("no tiene ningun valor pagado");
  if (netPay < 0) fail("las deducciones son mayores que lo devengado");
  if (row.netPaid !== undefined && row.netPaid !== null && Math.abs(round2(row.netPaid) - netPay) > 1) {
    fail(`el neto no cuadra: devengos ${grossTotal} - deducciones ${totalDeductions} = ${netPay}, pero escribio que se pago ${round2(row.netPaid)}`);
  }

  return {
    employeeId: employee.id,
    grossTotal,
    totalDeductions,
    netPay,
    // Los aportes patronales no se digitan: la nomina electronica no los lleva.
    employerCostTotal: 0,
    items: [...items, ...deductionItems],
    summary: {
      source: "PAID_ENTRY",
      employeeId: employee.id,
      employeeName: who,
      period: { startDate: periodStart.toISOString(), endDate: periodEnd.toISOString() },
      daysWorked: row.daysWorked,
      workedDays: row.daysWorked,
      devengados: {
        salary: v(row.salary),
        transportAllowance: v(row.transportAllowance),
        overtimeDay: v(row.overtimeDay),
        overtimeNight: v(row.overtimeNight),
        nightSurcharge: v(row.nightSurcharge),
        sundaySurcharge: v(row.sundaySurcharge),
        commission: v(row.commission),
        vacationPay: v(row.vacationPay),
        sickLeaveEps: v(row.sickLeave),
        nonSalaryBonus: v(row.nonSalaryBonus),
        total: grossTotal,
      },
      novedades: { vacationBusinessDays: v(row.vacationDays), sickLeaveDays: v(row.sickLeaveDays) },
      deducciones: {
        health: v(row.health),
        pension: v(row.pension),
        solidarityFund: v(row.solidarityFund),
        withholdingTax: v(row.withholdingTax),
        adicionales: [
          ...(v(row.loanDeduction) > 0 ? [{ id: "loan", type: "LOAN_DEDUCTION", description: "Libranza", amount: v(row.loanDeduction) }] : []),
          ...(v(row.otherDeductions) > 0 ? [{ id: "other", type: "OTHER", description: "Otros descuentos", amount: v(row.otherDeductions) }] : []),
        ],
        total: totalDeductions,
      },
      netPay,
      generatedAt: new Date().toISOString(),
    },
  };
}
