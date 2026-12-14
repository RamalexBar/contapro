import { describe, expect, it, vi } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { CreatePayrollData, EmployeeCalculationResult, IPayrollRepository, PayrollRecord, PayrollWithDetails } from "../../domain/payroll.repository";
import { RegisterPaidPayrollUseCase } from "./register-paid-payroll.use-case";

class FakeRepo implements Partial<IPayrollRepository> {
  existing: PayrollWithDetails[] = [];
  created: (PayrollRecord & { entryMode?: string }) | null = null;
  saved: EmployeeCalculationResult[] = [];
  async listMonthWithDetails(): Promise<PayrollWithDetails[]> {
    return this.existing;
  }
  async create(data: CreatePayrollData): Promise<PayrollRecord> {
    this.created = { id: "p1", companyId: "c1", branchId: data.branchId ?? null, status: "DRAFT", calculatedAt: null, paidAt: null, ...data };
    return this.created;
  }
  async saveCalculationResults(_id: string, results: EmployeeCalculationResult[]): Promise<void> {
    this.saved = results;
  }
  async updateStatus(_id: string, status: string): Promise<PayrollRecord> {
    this.created!.status = status;
    return this.created!;
  }
}

class FakeAudit implements IAuditLogRepository {
  async create(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    return { id: "a", metadata: input.metadata ?? null, createdAt: new Date(), ...input };
  }
  async list(): Promise<AuditLogEntry[]> {
    return [];
  }
}

const EMPLOYEES: Record<string, { id: string; firstName: string; lastName: string; baseSalary: number }> = {
  "e-1": { id: "e-1", firstName: "Ana", lastName: "Rios", baseSalary: 1_750_905 },
  "e-2": { id: "e-2", firstName: "Luis", lastName: "Paz", baseSalary: 2_000_000 },
};

function setup() {
  const repo = new FakeRepo();
  const post = { execute: vi.fn().mockResolvedValue(null) };
  const issue = { issueMonth: vi.fn().mockResolvedValue({ monthComplete: true, sent: 2, failed: 0, alreadyAccepted: 0, deleted: 0 }) };
  const useCase = new RegisterPaidPayrollUseCase(
    repo as unknown as IPayrollRepository,
    { findByIdOrThrow: async (id: string) => EMPLOYEES[id] },
    post,
    issue,
    new AuditService(new FakeAudit()),
    () => new Date("2026-12-14T12:00:00Z")
  );
  return { repo, post, issue, useCase };
}

const run = <T>(fn: () => Promise<T>) =>
  tenantStorage.run({ companyId: "c1", branchId: null, userId: "u1", roles: [], permissions: new Set() }, fn);

const row = (employeeId: string, salary: number) => ({ employeeId, daysWorked: 30, salary, health: round(salary * 0.04), pension: round(salary * 0.04) });
const round = (n: number) => Math.round(n);

describe("RegisterPaidPayrollUseCase", () => {
  it("guarda el mes como nomina ya pagada, aprobada, y transmite la nomina electronica", async () => {
    const { repo, post, issue, useCase } = setup();
    const result = await run(() => useCase.execute({ year: 2026, month: 7, postAccounting: false, rows: [row("e-1", 1_750_905), row("e-2", 2_000_000)] }));

    expect(repo.created).toMatchObject({ entryMode: "PAID_ENTRY", periodType: "MONTHLY", status: "APPROVED", month: 7 });
    expect(repo.created!.endDate.toISOString().slice(0, 10)).toBe("2026-07-31");
    expect(repo.saved).toHaveLength(2);
    expect(post.execute).not.toHaveBeenCalled();
    expect(issue.issueMonth).toHaveBeenCalledWith(2026, 7);
    expect(result.electronic.sent).toBe(2);
  });

  it("contabiliza solo si se pide", async () => {
    const { post, useCase } = setup();
    await run(() => useCase.execute({ year: 2026, month: 8, postAccounting: true, rows: [row("e-1", 1_750_905)] }));
    expect(post.execute).toHaveBeenCalledTimes(1);
  });

  it("no guarda nada si el mes ya tiene nomina, si es un mes futuro o si una fila esta mal", async () => {
    const { repo, useCase } = setup();
    await expect(run(() => useCase.execute({ year: 2027, month: 1, postAccounting: false, rows: [row("e-1", 1)] }))).rejects.toThrow(/meses que ya pasaron/);
    await expect(
      run(() => useCase.execute({ year: 2026, month: 9, postAccounting: false, rows: [row("e-1", 1_750_905), { ...row("e-2", 2_000_000), netPaid: 5 }] }))
    ).rejects.toThrow(/Luis Paz: el neto no cuadra/);
    expect(repo.created).toBeNull();

    repo.existing = [{} as PayrollWithDetails];
    await expect(run(() => useCase.execute({ year: 2026, month: 10, postAccounting: false, rows: [row("e-1", 1_750_905)] }))).rejects.toThrow(/Ya hay una nomina/);
    await expect(
      run(() => useCase.execute({ year: 2026, month: 10, postAccounting: false, rows: [row("e-1", 1), row("e-1", 1)] }))
    ).rejects.toThrow(/repetido/);
  });
});
