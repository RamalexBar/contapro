import { describe, expect, it } from "vitest";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IPayrollDeductionRepository } from "../../domain/payroll-deduction.repository";
import type { IPayrollRepository } from "../../domain/payroll.repository";
import { ReopenPayrollUseCase, type IPayrollReopenPorts } from "./reopen-payroll.use-case";

function setup(status: string, opts: { electronic?: boolean } = {}) {
  const calls: string[] = [];
  const payroll = { id: "p1", status, year: 2026, month: 12 };
  const repo = {
    findByIdOrThrow: async () => payroll,
    findWithDetailsOrThrow: async () => ({
      ...payroll,
      details: [
        {
          items: [
            { conceptCode: "LOAN_DEDUCTION", amount: 50_000, payrollDeductionId: "d1" },
            { conceptCode: "SALARY", amount: 1_000_000, payrollDeductionId: null },
          ],
        },
      ],
    }),
    updateStatus: async (_id: string, s: string) => {
      calls.push(`status:${s}`);
      return { ...payroll, status: s };
    },
  } as unknown as IPayrollRepository;
  const deductionRepo = {
    applyPeriodAmount: async (id: string, amount: number) => {
      calls.push(`deduction:${id}:${amount}`);
    },
  } as unknown as IPayrollDeductionRepository;
  const ports: IPayrollReopenPorts = {
    hasElectronicPayrollForMonth: async () => opts.electronic ?? false,
    voidPayrollJournalEntry: async () => void calls.push("void"),
    unmarkCommissions: async () => void calls.push("commissions"),
  };
  const audit = { record: async () => undefined } as unknown as AuditService;
  return { useCase: new ReopenPayrollUseCase(repo, deductionRepo, ports, audit), calls };
}

describe("ReopenPayrollUseCase", () => {
  it("undoes the approval: gives back the loan amount, voids the entry, frees commissions, back to CALCULATED", async () => {
    const { useCase, calls } = setup("APPROVED");
    const result = await useCase.execute("p1");
    expect(result.status).toBe("CALCULATED");
    expect(calls).toEqual(["deduction:d1:-50000", "void", "commissions", "status:CALCULATED"]);
  });

  it("refuses a paid payroll", async () => {
    const { useCase, calls } = setup("PAID");
    await expect(useCase.execute("p1")).rejects.toThrow(/ya se pago/);
    expect(calls).toEqual([]);
  });

  it("refuses when the month's electronic payroll already exists for the DIAN", async () => {
    const { useCase, calls } = setup("APPROVED", { electronic: true });
    await expect(useCase.execute("p1")).rejects.toThrow(/nota de ajuste/);
    expect(calls).toEqual([]);
  });

  it("refuses a payroll that is not approved", async () => {
    const { useCase } = setup("CALCULATED");
    await expect(useCase.execute("p1")).rejects.toThrow(/Solo se puede reabrir/);
  });
});
