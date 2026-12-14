import { getTenantContext } from "../../../../shared/context/request-context";
import { ConflictError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { PostPayrollJournalEntryUseCase } from "../../../accounting/application/use-cases/post-payroll-journal-entry.use-case";
import type { IPayrollRepository, PayrollRecord } from "../../domain/payroll.repository";
import { buildPaidPayrollResult, type PaidPayrollEmployee, type PaidPayrollRow } from "../paid-payroll-entry";
import type { IssueElectronicPayrollResult, IssueElectronicPayrollUseCase } from "./issue-electronic-payroll.use-case";

export interface RegisterPaidPayrollInput {
  year: number;
  month: number;
  branchId?: string;
  /** Si la contabilidad de esos meses se lleva en Contapro. Si se llevo en otro programa, no (duplicaria). */
  postAccounting: boolean;
  rows: PaidPayrollRow[];
}

export interface RegisterPaidPayrollResult {
  payroll: PayrollRecord;
  electronic: IssueElectronicPayrollResult;
}

/**
 * "Nomina ya pagada" (meses atrasados de nomina electronica): guarda un periodo mensual con los valores
 * digitados o importados de Excel, lo deja aprobado y transmite la nomina electronica del mes con el
 * mismo flujo de siempre (IssueElectronicPayrollUseCase -> Factus). No recalcula nada.
 */
export class RegisterPaidPayrollUseCase {
  constructor(
    private readonly repo: IPayrollRepository,
    private readonly employeeRepo: { findByIdOrThrow(id: string): Promise<PaidPayrollEmployee> },
    private readonly postPayrollJournalEntry: Pick<PostPayrollJournalEntryUseCase, "execute">,
    private readonly issueElectronicPayroll: Pick<IssueElectronicPayrollUseCase, "issueMonth">,
    private readonly audit: AuditService,
    private readonly now: () => Date = () => new Date()
  ) {}

  async execute(input: RegisterPaidPayrollInput): Promise<RegisterPaidPayrollResult> {
    const { year, month } = input;
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2021) {
      throw new ValidationError("Mes o año invalido");
    }
    const periodStart = new Date(Date.UTC(year, month - 1, 1));
    const periodEnd = new Date(Date.UTC(year, month, 0));
    const today = this.now();
    if (periodStart.getTime() > Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)) {
      throw new ValidationError("Solo se registran nominas de meses que ya pasaron o del mes en curso");
    }
    if (input.rows.length === 0) throw new ValidationError("Agregue al menos un empleado");
    const ids = input.rows.map((r) => r.employeeId);
    if (new Set(ids).size !== ids.length) throw new ValidationError("Hay un empleado repetido en la lista");

    const existing = await this.repo.listMonthWithDetails(year, month);
    if (existing.length > 0) {
      throw new ConflictError(`Ya hay una nomina de ${month}/${year} en Contapro. Use esa (Nomina → Emitir nomina electronica).`);
    }

    // Todo se valida antes de guardar: si una fila esta mal, no queda nada a medias.
    const results = [];
    for (const row of input.rows) {
      const employee = await this.employeeRepo.findByIdOrThrow(row.employeeId);
      results.push(buildPaidPayrollResult(employee, row, periodStart, periodEnd));
    }

    const created = await this.repo.create({
      branchId: input.branchId,
      year,
      month,
      periodType: "MONTHLY",
      startDate: periodStart,
      endDate: periodEnd,
      createdByUserId: getTenantContext().userId,
      entryMode: "PAID_ENTRY",
    });
    await this.repo.saveCalculationResults(created.id, results);
    const payroll = await this.repo.updateStatus(created.id, "APPROVED", { calculatedAt: today });

    await this.audit.record({
      action: "PAYROLL_PAID_ENTRY_REGISTERED",
      entityType: "Payroll",
      entityId: payroll.id,
      description: `Nomina ya pagada registrada: ${month}/${year}, ${results.length} empleado(s)${input.postAccounting ? ", contabilizada" : ""}`,
      metadata: { year, month, employees: results.length, postAccounting: input.postAccounting },
    });

    if (input.postAccounting) {
      await this.postPayrollJournalEntry.execute({
        payrollId: payroll.id,
        year,
        month,
        endDate: periodEnd,
        details: results.map((r) => ({
          grossTotal: r.grossTotal,
          netPay: r.netPay,
          totalDeductions: r.totalDeductions,
          items: r.items.map((i) => ({ conceptCode: i.conceptCode, amount: i.amount })),
        })),
      });
    }

    const electronic = await this.issueElectronicPayroll.issueMonth(year, month);
    return { payroll, electronic };
  }
}
