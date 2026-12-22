import type { PayrollHourKind } from "../application/payroll-calculator";

/** Horas extra / recargos digitados en «Liquidar nomina» para un empleado en un periodo. */
export interface PayrollHourNoveltyRecord {
  id: string;
  payrollId: string;
  employeeId: string;
  kind: PayrollHourKind;
  hours: number;
}

export interface IPayrollHourNoveltyRepository {
  listForPayroll(payrollId: string, employeeId?: string): Promise<PayrollHourNoveltyRecord[]>;
  create(data: { payrollId: string; employeeId: string; kind: PayrollHourKind; hours: number; createdByUserId: string }): Promise<PayrollHourNoveltyRecord>;
  findByIdOrThrow(id: string): Promise<PayrollHourNoveltyRecord>;
  delete(id: string): Promise<void>;
}
