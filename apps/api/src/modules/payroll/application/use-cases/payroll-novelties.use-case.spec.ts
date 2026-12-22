import { beforeEach, describe, expect, it, vi } from "vitest";

const ctx = { userId: "u1", companyId: "c1", permissions: new Set<string>(["timeoff.manage"]) };
vi.mock("../../../../shared/context/request-context", () => ({ getTenantContext: () => ctx }));

import { PayrollNoveltiesUseCase, type PayrollNoveltiesDeps } from "./payroll-novelties.use-case";
import type { PayrollRecord } from "../../domain/payroll.repository";

function makePayroll(overrides: Partial<PayrollRecord> = {}): PayrollRecord {
  return {
    id: "p1",
    companyId: "c1",
    branchId: null,
    year: 2026,
    month: 12,
    periodType: "BIWEEKLY",
    startDate: new Date("2026-12-01T00:00:00Z"),
    endDate: new Date("2026-12-15T00:00:00Z"),
    status: "CALCULATED",
    createdByUserId: "u1",
    calculatedAt: null,
    paidAt: null,
    entryMode: "CALCULATED",
    ...overrides,
  };
}

function setup(payroll = makePayroll()) {
  const hours: Array<{ id: string; payrollId: string; employeeId: string; kind: string; hours: number }> = [];
  const vacation = {
    id: "v1",
    employeeId: "e1",
    startDate: new Date("2026-12-07T00:00:00Z"),
    endDate: new Date("2026-12-12T00:00:00Z"),
    daysTaken: 5,
    status: "APPROVED",
  };
  const deps = {
    payrollRepo: { findByIdOrThrow: vi.fn(async () => payroll), setEmployeeIds: vi.fn(async () => undefined) },
    employeeRepo: {
      findByIdOrThrow: vi.fn(async (id: string) => ({ id, firstName: "Ana", lastName: "Aguirre" })),
      listActiveForPeriod: vi.fn(async () => [{ id: "e1" }, { id: "e2" }, { id: "e3" }] as never[]),
    },
    hourRepo: {
      listForPayroll: vi.fn(async () => hours),
      create: vi.fn(async (d: { payrollId: string; employeeId: string; kind: string; hours: number }) => {
        const row = { id: `h${hours.length + 1}`, ...d };
        hours.push(row);
        return row;
      }),
      findByIdOrThrow: vi.fn(async (id: string) => hours.find((h) => h.id === id)!),
      delete: vi.fn(async (id: string) => {
        hours.splice(hours.findIndex((h) => h.id === id), 1);
      }),
    },
    timeOffRepo: {
      listVacations: vi.fn(async () => [vacation]),
      listLeavePermissions: vi.fn(async () => []),
      listSickLeaves: vi.fn(async () => []),
      listAbsences: vi.fn(async () => []),
      findVacationByIdOrThrow: vi.fn(async () => vacation),
      findLeavePermissionByIdOrThrow: vi.fn(),
      findSickLeaveByIdOrThrow: vi.fn(),
      findAbsenceByIdOrThrow: vi.fn(),
      decideVacation: vi.fn(async (_id: string, d: { status: string }) => {
        vacation.status = d.status;
        return vacation;
      }),
      decideLeavePermission: vi.fn(),
      decideSickLeave: vi.fn(),
      deleteAbsence: vi.fn(),
    },
    bonusRepo: { list: vi.fn(async () => []) },
    deductionRepo: {
      list: vi.fn(async () => [
        { id: "d1", employeeId: "e1", type: "LOAN_DEDUCTION", description: "Libranza", amountPerPeriod: 100000, totalAmount: 1000000, remainingBalance: 500000, status: "ACTIVE" },
      ]),
      findByIdOrThrow: vi.fn(async () => ({ id: "d1", amountPerPeriod: 100000, totalAmount: 1000000, remainingBalance: 500000 })),
    },
    requestVacation: { execute: vi.fn(async () => ({ id: "v9" })) },
    requestLeavePermission: { execute: vi.fn(async () => ({ id: "l9" })) },
    submitSickLeave: { execute: vi.fn(async () => ({ id: "s9" })) },
    registerAbsence: { execute: vi.fn(async () => ({})) },
    approveTimeOff: { execute: vi.fn(async () => ({})) },
    createBonus: { execute: vi.fn(async () => ({})) },
    cancelBonus: { execute: vi.fn(async () => ({})) },
    createDeduction: { execute: vi.fn(async () => ({})) },
    cancelDeduction: { execute: vi.fn(async () => ({})) },
    calculate: { execute: vi.fn(async () => payroll) },
    audit: { record: vi.fn(async () => undefined) },
  };
  return { deps, hours, vacation, useCase: new PayrollNoveltiesUseCase(deps as unknown as PayrollNoveltiesDeps) };
}

describe("PayrollNoveltiesUseCase («Liquidar nomina»)", () => {
  beforeEach(() => {
    ctx.permissions = new Set(["timeoff.manage"]);
  });

  it("registers typed overtime hours and recalculates the payroll", async () => {
    const { deps, hours, useCase } = setup();
    await useCase.add("p1", { kind: "HOURS", employeeId: "e1", hourKind: "OVERTIME_DAY", hours: 4 });
    expect(hours).toHaveLength(1);
    expect(hours[0]).toMatchObject({ payrollId: "p1", employeeId: "e1", kind: "OVERTIME_DAY", hours: 4 });
    expect(deps.calculate.execute).toHaveBeenCalledWith("p1");
  });

  it("registers a vacation already approved, through the Horarios use cases", async () => {
    const { deps, useCase } = setup();
    await useCase.add("p1", {
      kind: "VACATION",
      employeeId: "e1",
      startDate: new Date("2026-12-02T00:00:00Z"),
      endDate: new Date("2026-12-05T00:00:00Z"),
    });
    // Solo los campos de la vacacion (sin "kind"): Prisma rechaza campos que no existen.
    expect(deps.requestVacation.execute).toHaveBeenCalledWith({
      employeeId: "e1",
      startDate: new Date("2026-12-02T00:00:00Z"),
      endDate: new Date("2026-12-05T00:00:00Z"),
      daysTaken: undefined,
    });
    expect(deps.approveTimeOff.execute).toHaveBeenCalledWith("vacation", "v9", expect.anything());
    expect(deps.calculate.execute).toHaveBeenCalled();
  });

  it("rejects dates outside the payroll period", async () => {
    const { useCase } = setup();
    await expect(
      useCase.add("p1", { kind: "SICK_LEAVE", employeeId: "e1", type: "GENERAL", startDate: new Date("2026-12-20T00:00:00Z"), endDate: new Date("2026-12-22T00:00:00Z") })
    ).rejects.toThrow(/no caen en este periodo/);
  });

  it("a one-time deduction is a libranza whose total equals the installment", async () => {
    const { deps, useCase } = setup();
    await useCase.add("p1", { kind: "DEDUCTION", employeeId: "e1", amount: 150000, description: "Anticipo" });
    expect(deps.createDeduction.execute).toHaveBeenCalledWith(expect.objectContaining({ amountPerPeriod: 150000, totalAmount: 150000 }));
  });

  it("does not touch an approved payroll", async () => {
    const { useCase } = setup(makePayroll({ status: "APPROVED" }));
    await expect(useCase.add("p1", { kind: "BONUS", employeeId: "e1", amount: 50000, description: "Rodamiento" })).rejects.toThrow(/reabrir/);
  });

  it("needs the time-off permission for vacations, sick leaves, licences and absences", async () => {
    ctx.permissions = new Set();
    const { useCase } = setup();
    await expect(useCase.add("p1", { kind: "ABSENCE", employeeId: "e1", date: new Date("2026-12-03T00:00:00Z") })).rejects.toThrow(/permiso/);
  });

  it("removing a vacation inside the period cancels it and recalculates", async () => {
    const { deps, vacation, useCase } = setup();
    await useCase.remove("p1", "VACATION", "v1");
    expect(vacation.status).toBe("REJECTED");
    expect(deps.calculate.execute).toHaveBeenCalled();
  });

  it("lists novelties and locks a recurring deduction", async () => {
    const { useCase } = setup();
    const list = await useCase.list("p1");
    expect(list.find((n) => n.source === "VACATION")).toMatchObject({ quantity: 5, lockedReason: undefined });
    expect(list.find((n) => n.source === "DEDUCTION")?.lockedReason).toMatch(/recurrente/);
    await expect(useCase.remove("p1", "DEDUCTION", "d1")).rejects.toThrow(/recurrente/);
  });

  it("quitar y agregar empleados de la nomina (como Siigo) y se recalcula", async () => {
    const { useCase, deps } = setup();
    await useCase.changeEmployees("p1", "REMOVE", "e2");
    expect(deps.payrollRepo.setEmployeeIds).toHaveBeenLastCalledWith("p1", ["e1", "e3"]);
    expect(deps.calculate.execute).toHaveBeenCalledWith("p1");

    const one = setup(makePayroll({ employeeIds: ["e1"] }));
    await expect(one.useCase.changeEmployees("p1", "REMOVE", "e1")).rejects.toThrow(/al menos un empleado/);
    await one.useCase.changeEmployees("p1", "ADD", "e3");
    expect(one.deps.payrollRepo.setEmployeeIds).toHaveBeenLastCalledWith("p1", ["e1", "e3"]);
    await expect(one.useCase.changeEmployees("p1", "ADD", "e9")).rejects.toThrow(/no está activo/);
  });
});
