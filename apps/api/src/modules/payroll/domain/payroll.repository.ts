export interface PayrollRecord {
  id: string;
  companyId: string;
  branchId: string | null;
  year: number;
  month: number;
  periodType: string;
  startDate: Date;
  endDate: Date;
  status: string;
  createdByUserId: string;
  calculatedAt: Date | null;
  paidAt: Date | null;
  /** CALCULATED (liquidada por Contapro) o PAID_ENTRY ("Nomina ya pagada", valores digitados). */
  entryMode?: string;
  /** Empleados escogidos para la nomina; vacio = todos los activos del periodo. */
  employeeIds?: string[];
  /** Solo en list(): suma del neto a pagar y numero de empleados liquidados. */
  totalNetPay?: number;
  employeeCount?: number;
}

export interface PayrollItemRecord {
  id: string;
  conceptCode: string;
  quantity: number | null;
  rate: number | null;
  amount: number;
  payrollDeductionId: string | null;
}

export interface PayrollDetailRecord {
  id: string;
  employeeId: string;
  grossTotal: number;
  totalDeductions: number;
  netPay: number;
  employerCostTotal: number;
  status: string;
  items: PayrollItemRecord[];
  payslip: { id: string; generatedAt: Date; fileUrl: string | null; summaryJson: Record<string, unknown> } | null;
  /** Nomina electronica del mes ligada a este detalle (solo el de la nomina que cierra el mes). */
  electronicPayroll?: { fullNumber: string; status: string; adjustmentNumber: string | null } | null;
}

export interface PayslipDocumentRecord {
  id: string;
  payrollDetailId: string;
  generatedAt: Date;
  fileUrl: string | null;
  summaryJson: Record<string, unknown>;
  /** Renglones de la liquidacion (con dias/horas), para el PDF. Solo en findPayslipByIdOrThrow. */
  items?: Array<{ conceptCode: string; quantity: number | null; rate: number | null; amount: number }>;
}

export interface PayrollWithDetails extends PayrollRecord {
  details: PayrollDetailRecord[];
}

export interface CreatePayrollData {
  branchId?: string;
  year: number;
  month: number;
  periodType: string;
  startDate: Date;
  endDate: Date;
  createdByUserId: string;
  entryMode?: string;
  employeeIds?: string[];
}

export interface PayrollItemCalc {
  conceptCode: string;
  quantity?: number;
  rate?: number;
  amount: number;
  /** Presente si el item viene de una PayrollDeduction (libranza/embargo) -- ver
   * applyPeriodAmount en payroll-deduction.repository.ts. */
  payrollDeductionId?: string;
}

export interface EmployeeCalculationResult {
  employeeId: string;
  grossTotal: number;
  totalDeductions: number;
  netPay: number;
  employerCostTotal: number;
  items: PayrollItemCalc[];
  /** Desglose legible para PayslipDocument.summaryJson (el PDF queda para despues, ver modelo). */
  summary: Record<string, unknown>;
}

export interface IPayrollRepository {
  create(data: CreatePayrollData): Promise<PayrollRecord>;
  findByIdOrThrow(id: string): Promise<PayrollRecord>;
  setEmployeeIds(id: string, employeeIds: string[]): Promise<void>;
  findWithDetailsOrThrow(id: string): Promise<PayrollWithDetails>;
  /** Todas las nominas de la empresa en ese mes (quincenas y sucursales), con su detalle. */
  listMonthWithDetails(year: number, month: number): Promise<PayrollWithDetails[]>;
  findPayslipByIdOrThrow(id: string): Promise<PayslipDocumentRecord>;
  list(filter?: { year?: number; branchId?: string }): Promise<PayrollRecord[]>;
  /** Transaccional: borra el detalle previo (si es un recalculo) y persiste el nuevo. */
  saveCalculationResults(payrollId: string, results: EmployeeCalculationResult[]): Promise<void>;
  updateStatus(id: string, status: string, extra?: { calculatedAt?: Date; paidAt?: Date }): Promise<PayrollRecord>;
}
