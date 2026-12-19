import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { startOfDayInBogota } from "@erp/shared-utils";
import { getTenantContext } from "../../../shared/context/request-context";
import type { RegisterTransferUseCase } from "../application/use-cases/register-transfer.use-case";

const side = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("BANK"), bankAccountId: z.string().uuid() }),
  z.object({ kind: z.literal("CASH"), ledgerAccountId: z.string().uuid().optional() }),
]);

const transferSchema = z.object({
  from: side,
  to: side,
  amount: z.number().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().max(250).optional(),
});

/** POST/GET /transfers: traslados de fondos entre caja y bancos. */
export class TransfersController {
  constructor(private readonly useCase: RegisterTransferUseCase) {}

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = transferSchema.parse(req.body);
      // Mediodia en Bogota: la fecha no se corre de dia en ningun reporte.
      const date = new Date(startOfDayInBogota(body.date).getTime() + 12 * 3600 * 1000);
      const branchId = getTenantContext().branchId ?? undefined;
      res.status(201).json(await this.useCase.execute({ ...body, date, branchId }));
    } catch (err) {
      next(err);
    }
  };

  list = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.useCase.list());
    } catch (err) {
      next(err);
    }
  };
}
