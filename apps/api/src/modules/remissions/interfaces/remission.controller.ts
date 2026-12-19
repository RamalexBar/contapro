import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { startOfDayInBogota } from "@erp/shared-utils";
import type { RemissionUseCases } from "../application/remission.use-cases";

const createSchema = z.object({
  branchId: z.string().uuid(),
  customerId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  observation: z.string().trim().max(250).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid().nullable().optional(),
        description: z.string().trim().min(1).max(250),
        quantity: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        taxPercent: z.number().min(0).max(100),
      })
    )
    .min(1),
});

/** /remissions: crear, listar, ver y anular remisiones. */
export class RemissionController {
  constructor(private readonly useCases: RemissionUseCases) {}

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createSchema.parse(req.body);
      // Mediodia en Bogota: la fecha no se corre de dia en ningun reporte.
      const date = new Date(startOfDayInBogota(body.date).getTime() + 12 * 3600 * 1000);
      res.status(201).json(await this.useCases.create({ ...body, date }));
    } catch (err) {
      next(err);
    }
  };

  list = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = z.enum(["PENDING", "INVOICED", "CANCELLED"]).optional().parse(req.query.status || undefined);
      const customerId = typeof req.query.customerId === "string" && req.query.customerId ? req.query.customerId : undefined;
      res.json(await this.useCases.list({ status, customerId }));
    } catch (err) {
      next(err);
    }
  };

  get = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.useCases.get(req.params.id!));
    } catch (err) {
      next(err);
    }
  };

  cancel = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.useCases.cancel(req.params.id!));
    } catch (err) {
      next(err);
    }
  };
}
