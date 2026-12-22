import { assertLegalSalaries } from "../salary-floor";
import type { IPayrollBonusRepository } from "../../domain/payroll-bonus.repository";
import { payrollIncludesMonthCommissions, type IPayrollCommissionReader } from "../../domain/payroll-commission.reader";
import { legalMonthlyHoursDivisor } from "../payroll-calculator";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IEmployeeRepository } from "../../../employees/domain/employee.repository";
import type { ITimeTrackingRepository } from "../../../timetracking/domain/timetracking.repository";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import type { IPayrollDeductionRepository } from "../../domain/payroll-deduction.repository";
import type { IPayrollParameterRepository } from "../../domain/payroll-parameter.repository";
import type { IPayrollNoveltyReader } from "../../domain/payroll-novelty.reader";
import type { IPayrollHourNoveltyRepository } from "../../domain/payroll-hour-novelty.repository";
import type { EmployeeCalculationResult, IPayrollRepository, PayrollRecord } from "../../domain/payroll.repository";
import { calculateEmployeePayroll } from "../payroll-calculator";

const RECALCULABLE_STATUSES = new Set(["DRAFT", "CALCULATED"]);

export class CalculatePayrollUseCase {
  constructor(
    private readonly payrollRepo: IPayrollRepository,
    private readonly employeeRepo: IEmployeeRepository,
    private readonly timeTrackingRepo: ITimeTrackingRepository,
    private readonly parameterRepo: IPayrollParameterRepository,
    private readonly deductionRepo: IPayrollDeductionRepository,
    private readonly companyReader: ICompanyReader,
    private readonly audit: AuditService,
    private readonly noveltyReader: IPayrollNoveltyReader,
    private readonly bonusRepo?: IPayrollBonusRepository,
    private readonly commissionReader?: IPayrollCommissionReader,
    /** Horas extra y recargos digitados en «Liquidar nomina» (se suman a las marcaciones). */
    private readonly hourRepo?: Pick<IPayrollHourNoveltyRepository, "listForPayroll">
  ) {}

  async execute(payrollId: string): Promise<PayrollRecord> {
    const payroll = await this.payrollRepo.findByIdOrThrow(payrollId);
    if (!RECALCULABLE_STATUSES.has(payroll.status)) {
      throw new ValidationError(
        `Solo se puede calcular una nomina en estado DRAFT o CALCULADA (actual: ${payroll.status})`
      );
    }

    const parameter = await this.parameterRepo.findByYearOrThrow(payroll.year);
    const company = await this.companyReader.findByIdOrThrow(payroll.companyId);
    const companyOptions = { exemptArt1141: company.payrollExemptArt1141 };
    const active = await this.employeeRepo.listActiveForPeriod(payroll.branchId, payroll.startDate, payroll.endDate);
    // Como Siigo: si se escogieron empleados para esta nomina, solo esos.
    const chosen = payroll.employeeIds ?? [];
    const employees = chosen.length > 0 ? active.filter((e) => chosen.includes(e.id)) : active;

    // Pisos legales: salario minimo (ordinario) y 13 SMMLV (integral).
    assertLegalSalaries(employees, parameter.minimumWage, legalMonthlyHoursDivisor(payroll.endDate, parameter.monthlyHoursDivisor) / 5);

    const manualHours = this.hourRepo ? await this.hourRepo.listForPayroll(payroll.id) : [];
    const results: EmployeeCalculationResult[] = [];
    for (const employee of employees) {
      const timeEntries = await this.timeTrackingRepo.listClosedForPeriod(employee.id, payroll.startDate, payroll.endDate);
      const activeDeductions = await this.deductionRepo.listActiveForEmployee(employee.id);
      const novelties = await this.noveltyReader.listForPeriod(employee.id, payroll.startDate, payroll.endDate);
      const bonuses = this.bonusRepo ? await this.bonusRepo.listActiveForPeriod(employee.id, payroll.startDate, payroll.endDate) : [];
      const commissions =
        this.commissionReader && payrollIncludesMonthCommissions(payroll)
          ? await this.commissionReader.pendingForEmployee(employee.id, payroll.year, payroll.month)
          : [];
      const commissionAmount = commissions.reduce((s, c) => s + c.amount, 0);
      results.push(
        calculateEmployeePayroll(employee, parameter, timeEntries, payroll.startDate, payroll.endDate, activeDeductions, companyOptions, novelties, bonuses, commissionAmount, manualHours.filter((h) => h.employeeId === employee.id))
      );
    }

    await this.payrollRepo.saveCalculationResults(payroll.id, results);
    const updated = await this.payrollRepo.updateStatus(payroll.id, "CALCULATED", { calculatedAt: new Date() });

    await this.audit.record({
      action: "PAYROLL_CALCULATED",
      entityType: "Payroll",
      entityId: updated.id,
      description: `Nomina calculada: ${updated.month}/${updated.year} (${results.length} empleados)`,
      metadata: { employeeCount: results.length, exemptArt1141: company.payrollExemptArt1141 },
    });

    return updated;
  }
}
