import { round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ForbiddenError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IEmployeeRepository } from "../../../employees/domain/employee.repository";
import type { ITimeOffRepository, TimeOffKind } from "../../../timetracking/domain/time-off.repository";
import type { IPayrollBonusRepository } from "../../domain/payroll-bonus.repository";
import type { IPayrollDeductionRepository } from "../../domain/payroll-deduction.repository";
import type { IPayrollHourNoveltyRepository } from "../../domain/payroll-hour-novelty.repository";
import type { IPayrollRepository, PayrollRecord } from "../../domain/payroll.repository";
import type { PayrollHourKind } from "../payroll-calculator";

/**
 * «Liquidar nomina» como en Siigo: las novedades de cada empleado se registran desde la misma tabla de
 * la nomina, y la nomina se recalcula al momento. No hay una tabla de novedades aparte: cada novedad se
 * guarda donde ya vivia (vacaciones, incapacidades, licencias y ausencias en Horarios; bonificaciones y
 * deducciones en Nomina), aprobada de una vez, asi el resto de Contapro (saldo de vacaciones, nomina
 * electronica, desprendible) la ve igual que si se hubiera registrado por su menu. Solo las horas extra
 * y recargos digitados tienen tabla propia (PayrollHourNovelty), sumadas a las marcaciones de Horarios.
 */
export type PayrollNoveltyInput =
  | { kind: "HOURS"; employeeId: string; hourKind: PayrollHourKind; hours: number }
  | { kind: "VACATION"; employeeId: string; startDate: Date; endDate: Date; daysTaken?: number }
  | { kind: "SICK_LEAVE"; employeeId: string; startDate: Date; endDate: Date; type: "GENERAL" | "LABOR_ARL" | "MATERNITY" }
  | {
      kind: "LEAVE";
      employeeId: string;
      type: "PERSONAL" | "PATERNITY" | "MATERNITY" | "BEREAVEMENT" | "OTHER";
      startDate: Date;
      endDate: Date;
      paid: boolean;
    }
  | { kind: "ABSENCE"; employeeId: string; date: Date; reason?: string }
  | { kind: "BONUS"; employeeId: string; amount: number; description: string }
  | { kind: "DEDUCTION"; employeeId: string; amount: number; description: string };

export type PayrollNoveltySource = PayrollNoveltyInput["kind"];

export interface PayrollNoveltyView {
  source: PayrollNoveltySource;
  id: string;
  employeeId: string;
  /** HOURS: el tipo de hora; SICK_LEAVE/LEAVE: el tipo; DEDUCTION: RECURRING o ONE_TIME. */
  type?: string;
  startDate?: string;
  endDate?: string;
  quantity?: number;
  amount?: number;
  description?: string;
  /** Por que no se puede quitar desde aqui (vacia = si se puede). */
  lockedReason?: string;
}

const EDITABLE = new Set(["DRAFT", "CALCULATED"]);
const day = (d: Date) => d.toISOString().slice(0, 10);
const NOTE = "Registrada al liquidar la nomina";

interface Exec<I, O = unknown> {
  execute(input: I): Promise<O>;
}

export interface PayrollNoveltiesDeps {
  payrollRepo: Pick<IPayrollRepository, "findByIdOrThrow" | "setEmployeeIds">;
  employeeRepo: Pick<IEmployeeRepository, "findByIdOrThrow" | "listActiveForPeriod">;
  hourRepo: IPayrollHourNoveltyRepository;
  timeOffRepo: Pick<
    ITimeOffRepository,
    | "listVacations"
    | "listLeavePermissions"
    | "listSickLeaves"
    | "listAbsences"
    | "findVacationByIdOrThrow"
    | "findLeavePermissionByIdOrThrow"
    | "findSickLeaveByIdOrThrow"
    | "findAbsenceByIdOrThrow"
    | "decideVacation"
    | "decideLeavePermission"
    | "decideSickLeave"
    | "deleteAbsence"
  >;
  bonusRepo: Pick<IPayrollBonusRepository, "list">;
  deductionRepo: Pick<IPayrollDeductionRepository, "list" | "findByIdOrThrow">;
  requestVacation: Exec<{ employeeId: string; startDate: Date; endDate: Date; daysTaken?: number }, { id: string }>;
  requestLeavePermission: Exec<{ employeeId: string; type: "PERSONAL" | "PATERNITY" | "MATERNITY" | "BEREAVEMENT" | "OTHER"; startDate: Date; endDate: Date; paid: boolean }, { id: string }>;
  submitSickLeave: Exec<{ employeeId: string; startDate: Date; endDate: Date; type: "GENERAL" | "LABOR_ARL" | "MATERNITY" }, { id: string }>;
  registerAbsence: Exec<{ employeeId: string; date: Date; type: "UNJUSTIFIED" | "JUSTIFIED"; reason?: string }>;
  approveTimeOff: { execute(kind: TimeOffKind, id: string, input: { note?: string }): Promise<unknown> };
  createBonus: Exec<{ employeeId: string; date: Date; amount: number; description: string }>;
  cancelBonus: Exec<string>;
  createDeduction: Exec<{
    employeeId: string;
    type: "LOAN_DEDUCTION" | "GARNISHMENT";
    description: string;
    amountPerPeriod: number;
    totalAmount?: number;
    startDate: Date;
  }>;
  cancelDeduction: Exec<string>;
  calculate: Exec<string, PayrollRecord>;
  audit: AuditService;
}

export class PayrollNoveltiesUseCase {
  constructor(private readonly d: PayrollNoveltiesDeps) {}

  /** Novedades de todos los empleados que tocan el periodo de la nomina. */
  async list(payrollId: string): Promise<PayrollNoveltyView[]> {
    const payroll = await this.d.payrollRepo.findByIdOrThrow(payrollId);
    const from = day(payroll.startDate);
    const to = day(payroll.endDate);
    const overlaps = (s: Date, e: Date) => day(s) <= to && day(e) >= from;
    const inside = (s: Date, e: Date) => day(s) >= from && day(e) <= to;
    const editable = this.editableReason(payroll);
    const lockRange = (s: Date, e: Date) =>
      editable ?? (inside(s, e) ? undefined : "Se cruza con otro periodo: cámbiela desde Vacaciones y permisos");

    const [hours, vacations, permissions, sickLeaves, absences, bonuses, deductions] = await Promise.all([
      this.d.hourRepo.listForPayroll(payrollId),
      this.d.timeOffRepo.listVacations(),
      this.d.timeOffRepo.listLeavePermissions({ status: "APPROVED" }),
      this.d.timeOffRepo.listSickLeaves({ status: "APPROVED" }),
      this.d.timeOffRepo.listAbsences(),
      this.d.bonusRepo.list({}),
      this.d.deductionRepo.list({ status: "ACTIVE" }),
    ]);

    const views: PayrollNoveltyView[] = [];
    for (const h of hours) {
      views.push({ source: "HOURS", id: h.id, employeeId: h.employeeId, type: h.kind, quantity: h.hours, lockedReason: editable });
    }
    for (const v of vacations) {
      if ((v.status !== "APPROVED" && v.status !== "TAKEN") || !overlaps(v.startDate, v.endDate)) continue;
      views.push({
        source: "VACATION",
        id: v.id,
        employeeId: v.employeeId,
        startDate: day(v.startDate),
        endDate: day(v.endDate),
        quantity: v.daysTaken,
        lockedReason: v.status === "TAKEN" ? "Ya se pagaron en una nomina aprobada" : lockRange(v.startDate, v.endDate),
      });
    }
    for (const p of permissions) {
      if (!overlaps(p.startDate, p.endDate)) continue;
      views.push({
        source: "LEAVE",
        id: p.id,
        employeeId: p.employeeId,
        type: p.type,
        startDate: day(p.startDate),
        endDate: day(p.endDate),
        description: p.paid ? "Remunerada" : "No remunerada",
        lockedReason: lockRange(p.startDate, p.endDate),
      });
    }
    for (const s of sickLeaves) {
      if (!overlaps(s.startDate, s.endDate)) continue;
      views.push({
        source: "SICK_LEAVE",
        id: s.id,
        employeeId: s.employeeId,
        type: s.type,
        startDate: day(s.startDate),
        endDate: day(s.endDate),
        lockedReason: lockRange(s.startDate, s.endDate),
      });
    }
    for (const a of absences) {
      if (!overlaps(a.date, a.date)) continue;
      views.push({
        source: "ABSENCE",
        id: a.id,
        employeeId: a.employeeId,
        type: a.type,
        startDate: day(a.date),
        endDate: day(a.date),
        description: a.reason ?? undefined,
        lockedReason: editable,
      });
    }
    for (const b of bonuses) {
      if (b.status !== "ACTIVE" || day(b.date) < from || day(b.date) > to) continue;
      views.push({ source: "BONUS", id: b.id, employeeId: b.employeeId, amount: b.amount, description: b.description, startDate: day(b.date), lockedReason: editable });
    }
    for (const x of deductions) {
      const oneTime = x.totalAmount !== null && x.totalAmount === x.amountPerPeriod && x.remainingBalance === x.totalAmount;
      views.push({
        source: "DEDUCTION",
        id: x.id,
        employeeId: x.employeeId,
        type: oneTime ? "ONE_TIME" : x.type === "GARNISHMENT" ? "GARNISHMENT" : "RECURRING",
        amount: x.remainingBalance !== null ? Math.min(x.amountPerPeriod, x.remainingBalance) : x.amountPerPeriod,
        description: x.description,
        lockedReason: editable ?? (oneTime ? undefined : "Es recurrente: se maneja en Más opciones → Deducciones recurrentes"),
      });
    }
    return views;
  }

  async add(payrollId: string, input: PayrollNoveltyInput): Promise<PayrollRecord> {
    const payroll = await this.editablePayroll(payrollId);
    const employee = await this.d.employeeRepo.findByIdOrThrow(input.employeeId);
    const from = day(payroll.startDate);
    const to = day(payroll.endDate);
    const assertInPeriod = (s: Date, e: Date) => {
      if (e.getTime() < s.getTime()) throw new ValidationError("La fecha final no puede ser anterior a la inicial");
      if (day(s) > to || day(e) < from) throw new ValidationError(`Las fechas no caen en este periodo (${from} a ${to})`);
    };

    let detail: string;
    switch (input.kind) {
      case "HOURS": {
        const hours = round2(input.hours);
        if (!(hours > 0) || hours > 400) throw new ValidationError("Escriba las horas (más de 0)");
        await this.d.hourRepo.create({ payrollId, employeeId: employee.id, kind: input.hourKind, hours, createdByUserId: getTenantContext().userId });
        detail = `${hours} h ${input.hourKind}`;
        break;
      }
      case "VACATION": {
        this.assertTimeOffPermission();
        assertInPeriod(input.startDate, input.endDate);
        const v = await this.d.requestVacation.execute({ employeeId: employee.id, startDate: input.startDate, endDate: input.endDate, daysTaken: input.daysTaken });
        await this.d.approveTimeOff.execute("vacation", v.id, { note: NOTE });
        detail = `vacaciones ${day(input.startDate)} a ${day(input.endDate)}`;
        break;
      }
      case "SICK_LEAVE": {
        this.assertTimeOffPermission();
        assertInPeriod(input.startDate, input.endDate);
        const s = await this.d.submitSickLeave.execute({ employeeId: employee.id, startDate: input.startDate, endDate: input.endDate, type: input.type });
        await this.d.approveTimeOff.execute("sick-leave", s.id, { note: NOTE });
        detail = `incapacidad ${input.type} ${day(input.startDate)} a ${day(input.endDate)}`;
        break;
      }
      case "LEAVE": {
        this.assertTimeOffPermission();
        assertInPeriod(input.startDate, input.endDate);
        const p = await this.d.requestLeavePermission.execute({
          employeeId: employee.id,
          type: input.type,
          startDate: input.startDate,
          endDate: input.endDate,
          paid: input.paid,
        });
        await this.d.approveTimeOff.execute("leave-permission", p.id, { note: NOTE });
        detail = `licencia ${input.type} ${day(input.startDate)} a ${day(input.endDate)}`;
        break;
      }
      case "ABSENCE": {
        this.assertTimeOffPermission();
        assertInPeriod(input.date, input.date);
        await this.d.registerAbsence.execute({ employeeId: employee.id, date: input.date, type: "UNJUSTIFIED", reason: input.reason });
        detail = `ausencia ${day(input.date)}`;
        break;
      }
      case "BONUS": {
        await this.d.createBonus.execute({ employeeId: employee.id, date: payroll.endDate, amount: input.amount, description: input.description });
        detail = `bonificacion ${input.amount}`;
        break;
      }
      case "DEDUCTION": {
        // Descuento de una sola vez: libranza con total = cuota, se salda al aprobar esta nomina.
        await this.d.createDeduction.execute({
          employeeId: employee.id,
          type: "LOAN_DEDUCTION",
          description: input.description,
          amountPerPeriod: input.amount,
          totalAmount: input.amount,
          startDate: payroll.startDate,
        });
        detail = `deduccion ${input.amount}`;
        break;
      }
    }

    await this.d.audit.record({
      action: "PAYROLL_NOVELTY_ADDED",
      entityType: "Payroll",
      entityId: payroll.id,
      description: `Novedad de nomina para ${employee.firstName} ${employee.lastName}: ${detail}`,
      metadata: { employeeId: employee.id, kind: input.kind },
    });
    return this.d.calculate.execute(payroll.id);
  }

  async remove(payrollId: string, source: PayrollNoveltySource, id: string): Promise<PayrollRecord> {
    const payroll = await this.editablePayroll(payrollId);
    const from = day(payroll.startDate);
    const to = day(payroll.endDate);
    const assertInside = (s: Date, e: Date) => {
      if (day(s) < from || day(e) > to) {
        throw new ValidationError("Esta novedad se cruza con otro periodo: cámbiela desde Vacaciones y permisos");
      }
    };
    const cancel = { status: "REJECTED", note: "Quitada al liquidar la nomina" };
    let employeeId: string;

    switch (source) {
      case "HOURS": {
        const h = await this.d.hourRepo.findByIdOrThrow(id);
        if (h.payrollId !== payroll.id) throw new ValidationError("Esa novedad es de otra nomina");
        await this.d.hourRepo.delete(id);
        employeeId = h.employeeId;
        break;
      }
      case "VACATION": {
        this.assertTimeOffPermission();
        const v = await this.d.timeOffRepo.findVacationByIdOrThrow(id);
        if (v.status !== "APPROVED") throw new ValidationError("Solo se pueden quitar vacaciones aprobadas y aun no pagadas");
        assertInside(v.startDate, v.endDate);
        await this.d.timeOffRepo.decideVacation(id, cancel);
        employeeId = v.employeeId;
        break;
      }
      case "LEAVE": {
        this.assertTimeOffPermission();
        const p = await this.d.timeOffRepo.findLeavePermissionByIdOrThrow(id);
        if (p.status !== "APPROVED") throw new ValidationError("Solo se pueden quitar licencias aprobadas");
        assertInside(p.startDate, p.endDate);
        await this.d.timeOffRepo.decideLeavePermission(id, cancel);
        employeeId = p.employeeId;
        break;
      }
      case "SICK_LEAVE": {
        this.assertTimeOffPermission();
        const s = await this.d.timeOffRepo.findSickLeaveByIdOrThrow(id);
        if (s.status !== "APPROVED") throw new ValidationError("Solo se pueden quitar incapacidades aprobadas");
        assertInside(s.startDate, s.endDate);
        await this.d.timeOffRepo.decideSickLeave(id, cancel);
        employeeId = s.employeeId;
        break;
      }
      case "ABSENCE": {
        this.assertTimeOffPermission();
        const a = await this.d.timeOffRepo.findAbsenceByIdOrThrow(id);
        assertInside(a.date, a.date);
        await this.d.timeOffRepo.deleteAbsence(id);
        employeeId = a.employeeId;
        break;
      }
      case "BONUS": {
        await this.d.cancelBonus.execute(id);
        employeeId = "";
        break;
      }
      case "DEDUCTION": {
        const x = await this.d.deductionRepo.findByIdOrThrow(id);
        const oneTime = x.totalAmount !== null && x.totalAmount === x.amountPerPeriod && x.remainingBalance === x.totalAmount;
        if (!oneTime) throw new ValidationError("Es una deduccion recurrente: cancélela en Más opciones → Deducciones recurrentes");
        await this.d.cancelDeduction.execute(id);
        employeeId = x.employeeId;
        break;
      }
    }

    await this.d.audit.record({
      action: "PAYROLL_NOVELTY_REMOVED",
      entityType: "Payroll",
      entityId: payroll.id,
      description: `Novedad de nomina quitada (${source})`,
      metadata: { source, id, employeeId },
    });
    return this.d.calculate.execute(payroll.id);
  }

  /** «+ Agregar empleado» / «Quitar de esta nomina» (como Siigo), y se recalcula. */
  async changeEmployees(payrollId: string, action: "ADD" | "REMOVE", employeeId: string): Promise<PayrollRecord> {
    const payroll = await this.editablePayroll(payrollId);
    const employee = await this.d.employeeRepo.findByIdOrThrow(employeeId);
    const active = await this.d.employeeRepo.listActiveForPeriod(payroll.branchId, payroll.startDate, payroll.endDate);
    let ids = payroll.employeeIds?.length ? payroll.employeeIds.filter((id) => active.some((e) => e.id === id)) : active.map((e) => e.id);
    if (action === "ADD") {
      if (!active.some((e) => e.id === employeeId)) {
        throw new ValidationError(`${employee.firstName} ${employee.lastName} no está activo en este periodo (revise su fecha de ingreso o de retiro)`);
      }
      if (!ids.includes(employeeId)) ids = [...ids, employeeId];
    } else {
      ids = ids.filter((id) => id !== employeeId);
      if (ids.length === 0) throw new ValidationError("La nómina debe tener al menos un empleado");
    }
    await this.d.payrollRepo.setEmployeeIds(payroll.id, ids);
    await this.d.audit.record({
      action: action === "ADD" ? "PAYROLL_EMPLOYEE_ADDED" : "PAYROLL_EMPLOYEE_REMOVED",
      entityType: "Payroll",
      entityId: payroll.id,
      description: `${action === "ADD" ? "Agregado a" : "Quitado de"} la nomina ${payroll.month}/${payroll.year}: ${employee.firstName} ${employee.lastName}`,
    });
    return this.d.calculate.execute(payroll.id);
  }

  private editableReason(payroll: PayrollRecord): string | undefined {
    if (payroll.entryMode === "PAID_ENTRY") return "Es una nómina ya pagada (valores digitados)";
    if (!EDITABLE.has(payroll.status)) return "La nómina ya está aprobada: use «Editar (reabrir)» para cambiarla";
    return undefined;
  }

  private async editablePayroll(payrollId: string): Promise<PayrollRecord> {
    const payroll = await this.d.payrollRepo.findByIdOrThrow(payrollId);
    const reason = this.editableReason(payroll);
    if (reason) throw new ValidationError(reason);
    return payroll;
  }

  private assertTimeOffPermission(): void {
    if (!getTenantContext().permissions.has("timeoff.manage")) {
      throw new ForbiddenError("Para registrar vacaciones, incapacidades, licencias o ausencias necesita el permiso de aprobarlas");
    }
  }
}
