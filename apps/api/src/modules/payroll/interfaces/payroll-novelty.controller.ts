import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { PAYROLL_HOUR_KINDS } from "../application/payroll-calculator";
import type { PayrollNoveltiesUseCase } from "../application/use-cases/payroll-novelties.use-case";

const employeeId = z.string().uuid();
const date = z.coerce.date();
const money = z.number().positive().max(1_000_000_000);

const addNoveltySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("HOURS"), employeeId, hourKind: z.enum(PAYROLL_HOUR_KINDS), hours: z.number().positive().max(400) }),
  z.object({ kind: z.literal("VACATION"), employeeId, startDate: date, endDate: date, daysTaken: z.number().positive().optional() }),
  z.object({ kind: z.literal("SICK_LEAVE"), employeeId, startDate: date, endDate: date, type: z.enum(["GENERAL", "LABOR_ARL", "MATERNITY"]) }),
  z.object({
    kind: z.literal("LEAVE"),
    employeeId,
    type: z.enum(["PERSONAL", "PATERNITY", "MATERNITY", "BEREAVEMENT", "OTHER"]),
    startDate: date,
    endDate: date,
    paid: z.boolean(),
  }),
  z.object({ kind: z.literal("ABSENCE"), employeeId, date, reason: z.string().trim().max(200).optional() }),
  z.object({ kind: z.literal("BONUS"), employeeId, amount: money, description: z.string().trim().min(1, "Escriba el concepto").max(200) }),
  z.object({ kind: z.literal("DEDUCTION"), employeeId, amount: money, description: z.string().trim().min(1, "Escriba el concepto").max(200) }),
]);
const sourceSchema = z.enum(["HOURS", "VACATION", "SICK_LEAVE", "LEAVE", "ABSENCE", "BONUS", "DEDUCTION"]);

/** «Liquidar nomina»: novedades por empleado desde la misma tabla de la nomina. */
export class PayrollNoveltyController {
  constructor(private readonly useCase: PayrollNoveltiesUseCase) {}

  list = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.useCase.list(req.params.id) });
    } catch (err) {
      next(err);
    }
  };

  add = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(201).json(await this.useCase.add(req.params.id, addNoveltySchema.parse(req.body)));
    } catch (err) {
      next(err);
    }
  };

  changeEmployees = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = z.object({ action: z.enum(["ADD", "REMOVE"]), employeeId }).parse(req.body);
      res.json(await this.useCase.changeEmployees(req.params.id, body.action, body.employeeId));
    } catch (err) {
      next(err);
    }
  };

  remove = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.useCase.remove(req.params.id, sourceSchema.parse(req.params.source), req.params.noveltyId));
    } catch (err) {
      next(err);
    }
  };
}
