import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import { prisma } from "../../../shared/prisma/prisma-client";
import type { PayrollHourKind } from "../application/payroll-calculator";
import type { IPayrollHourNoveltyRepository, PayrollHourNoveltyRecord } from "../domain/payroll-hour-novelty.repository";

type Row = { id: string; payrollId: string; employeeId: string; kind: string; hours: unknown };
const toRecord = (r: Row): PayrollHourNoveltyRecord => ({
  id: r.id,
  payrollId: r.payrollId,
  employeeId: r.employeeId,
  kind: r.kind as PayrollHourKind,
  hours: Number(r.hours),
});

export class PrismaPayrollHourNoveltyRepository implements IPayrollHourNoveltyRepository {
  async listForPayroll(payrollId: string, employeeId?: string): Promise<PayrollHourNoveltyRecord[]> {
    const companyId = getTenantContext().companyId;
    const rows = await prisma.payrollHourNovelty.findMany({ where: { companyId, payrollId, employeeId }, orderBy: { createdAt: "asc" } });
    return rows.map(toRecord);
  }

  async create(data: { payrollId: string; employeeId: string; kind: PayrollHourKind; hours: number; createdByUserId: string }): Promise<PayrollHourNoveltyRecord> {
    const companyId = getTenantContext().companyId;
    return toRecord(await prisma.payrollHourNovelty.create({ data: { ...data, companyId } }));
  }

  async findByIdOrThrow(id: string): Promise<PayrollHourNoveltyRecord> {
    const companyId = getTenantContext().companyId;
    const row = await prisma.payrollHourNovelty.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundError("PayrollHourNovelty", id);
    return toRecord(row);
  }

  async delete(id: string): Promise<void> {
    await this.findByIdOrThrow(id);
    const companyId = getTenantContext().companyId;
    await prisma.payrollHourNovelty.deleteMany({ where: { id, companyId } });
  }
}
