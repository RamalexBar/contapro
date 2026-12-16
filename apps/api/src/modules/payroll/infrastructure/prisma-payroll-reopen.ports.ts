import { prisma } from "../../../shared/prisma/prisma-client";
import type { IJournalEntryRepository } from "../../accounting/domain/journal-entry.repository";
import type { VoidJournalEntryUseCase } from "../../accounting/application/use-cases/void-journal-entry.use-case";
import type { IPayrollCommissionReader } from "../domain/payroll-commission.reader";
import type { IPayrollReopenPorts } from "../application/use-cases/reopen-payroll.use-case";

export class PrismaPayrollReopenPorts implements IPayrollReopenPorts {
  constructor(
    private readonly journalRepo: IJournalEntryRepository,
    private readonly voidEntry: VoidJournalEntryUseCase,
    private readonly commissionReader: IPayrollCommissionReader
  ) {}

  async hasElectronicPayrollForMonth(year: number, month: number): Promise<boolean> {
    const count = await prisma.electronicPayroll.count({ where: { payrollDetail: { payroll: { year, month } } } });
    return count > 0;
  }

  async voidPayrollJournalEntry(payrollId: string): Promise<void> {
    const entry = await this.journalRepo.findBySource("Payroll", payrollId);
    if (entry && entry.status !== "VOID") await this.voidEntry.execute(entry.id, { enforceClosedPeriod: true });
  }

  async unmarkCommissions(payrollId: string): Promise<void> {
    await this.commissionReader.unmarkPaidInPayroll?.(payrollId);
  }
}
