import { describe, expect, it } from "vitest";
import { buildPayrollPayload } from "../../electronic-invoicing/infrastructure/factus-invoicing-client";
import type { PayrollWithDetails } from "../domain/payroll.repository";
import { buildMonthlyElectronicPayrolls } from "./monthly-electronic-payroll";
import { buildPaidPayrollResult, type PaidPayrollRow } from "./paid-payroll-entry";

const EMPLOYEE = { id: "emp-1", firstName: "Ana", lastName: "Rios", baseSalary: 2_100_000 };
const START = new Date(Date.UTC(2026, 7, 1));
const END = new Date(Date.UTC(2026, 7, 31));

const ROW: PaidPayrollRow = {
  employeeId: "emp-1",
  daysWorked: 30,
  salary: 2_100_000,
  transportAllowance: 249_095,
  overtimeDayHours: 4,
  overtimeDay: 50_000,
  health: 84_000,
  pension: 84_000,
  netPaid: 2_231_095,
};

describe("buildPaidPayrollResult", () => {
  it("convierte lo pagado en los conceptos de la nomina electronica sin recalcular", () => {
    const r = buildPaidPayrollResult(EMPLOYEE, ROW, START, END);
    expect(r.grossTotal).toBe(2_399_095);
    expect(r.totalDeductions).toBe(168_000);
    expect(r.netPay).toBe(2_231_095);
    expect(r.items.find((i) => i.conceptCode === "SALARY")).toMatchObject({ amount: 2_100_000, quantity: 30 });
    expect(r.items.find((i) => i.conceptCode === "OVERTIME_DAY")).toMatchObject({ amount: 50_000, quantity: 4 });
    expect(r.summary).toMatchObject({ source: "PAID_ENTRY", netPay: 2_231_095 });
  });

  it("avisa cuando el neto no cuadra, faltan horas o dias, o hay valores negativos", () => {
    expect(() => buildPaidPayrollResult(EMPLOYEE, { ...ROW, netPaid: 2_000_000 }, START, END)).toThrow(/Ana Rios: el neto no cuadra/);
    expect(() => buildPaidPayrollResult(EMPLOYEE, { ...ROW, overtimeDayHours: 0 }, START, END)).toThrow(/cuantas horas/);
    expect(() => buildPaidPayrollResult(EMPLOYEE, { ...ROW, vacationPay: 100_000 }, START, END)).toThrow(/dias de vacaciones/);
    expect(() => buildPaidPayrollResult(EMPLOYEE, { ...ROW, health: -1 }, START, END)).toThrow(/negativo/);
    expect(() => buildPaidPayrollResult(EMPLOYEE, { ...ROW, daysWorked: 31 }, START, END)).toThrow(/30/);
  });

  it("llega a Factus con los mismos valores digitados (horas extra, vacaciones, prima, deducciones)", () => {
    const r = buildPaidPayrollResult(
      EMPLOYEE,
      { ...ROW, daysWorked: 25, salary: 1_750_000, vacationDays: 5, vacationPay: 350_000, serviceBonusDays: 180, serviceBonus: 1_000_000, loanDeduction: 100_000, netPaid: undefined },
      START,
      END
    );
    const payroll: PayrollWithDetails = {
      id: "p",
      companyId: "c",
      branchId: null,
      year: 2026,
      month: 8,
      periodType: "MONTHLY",
      startDate: START,
      endDate: END,
      status: "APPROVED",
      createdByUserId: "u",
      calculatedAt: null,
      paidAt: null,
      details: [
        {
          id: "d1",
          employeeId: "emp-1",
          grossTotal: r.grossTotal,
          totalDeductions: r.totalDeductions,
          netPay: r.netPay,
          employerCostTotal: 0,
          status: "CALCULATED",
          payslip: null,
          items: r.items.map((i, n) => ({ id: `i${n}`, conceptCode: i.conceptCode, quantity: i.quantity ?? null, rate: i.rate ?? null, amount: i.amount, payrollDeductionId: null })),
        },
      ],
    };
    const [monthly] = buildMonthlyElectronicPayrolls(2026, 8, [payroll])!;
    expect(monthly.daysWorked).toBe(25);
    expect(monthly.netPay).toBe(r.netPay);

    const payload = buildPayrollPayload(
      {
        referenceCode: "x",
        year: 2026,
        month: 8,
        periodicity: "MONTHLY",
        paymentDates: monthly.paymentDates,
        payment: { method: "CASH", bankName: null, accountNumber: null },
        worker: {
          documentType: "CC",
          documentNumber: "1",
          firstName: "Ana",
          otherNames: null,
          firstSurname: "Rios",
          secondSurname: null,
          address: "x",
          municipalityCode: "66001",
          integralSalary: false,
          workerTypeCode: "01",
          workerSubtypeCode: "00",
          contractTypeCode: "2",
          employeeCode: "1",
          salary: 2_100_000,
          entryDate: START,
          retirementDate: null,
          daysWorked: monthly.daysWorked,
        },
        items: monthly.items,
        netPay: monthly.netPay,
      },
      "range-1"
    ) as { accruals: Record<string, unknown>; deductions: Record<string, unknown> };

    expect(payload.accruals.suel).toEqual({ amount: "1750000.00" });
    expect(payload.accruals.hora).toEqual([{ quantity: "4.00", percentage: "25.00", amount: "50000.00", accrual_type_code: "1" }]);
    expect(payload.accruals.vaca).toEqual([{ quantity: 5, amount: "350000.00", accrual_type_code: "1" }]);
    expect(payload.accruals.prim).toEqual({ quantity: 180, amount: "1000000.00", accrual_type_code: "1" });
    expect(payload.deductions.libr).toEqual([{ amount: "100000.00", description: "Libranza" }]);
  });
});
