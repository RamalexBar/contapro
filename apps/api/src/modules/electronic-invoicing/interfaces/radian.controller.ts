import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { SendRadianEventUseCase } from "../application/use-cases/send-radian-event.use-case";

const personSchema = z.object({
  identificationDocumentCode: z.number().int().positive(),
  identification: z.string().trim().min(3).max(20),
  dv: z.string().trim().max(1).optional(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  jobTitle: z.string().trim().min(1).max(100),
  department: z.string().trim().min(1).max(100),
});

export const sendRadianEventSchema = z.object({
  eventCode: z.enum(["030", "031", "032", "033"]),
  claimConceptCode: z.enum(["01", "02", "03", "04"]).optional(),
  person: personSchema,
});

const setCufeSchema = z.object({ cufe: z.string().max(300) });

/** «Registro de eventos» (RADIAN) de las facturas de proveedores. */
export class RadianController {
  constructor(private readonly useCase: SendRadianEventUseCase) {}

  sendEvent = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = sendRadianEventSchema.parse(req.body);
      res.json(await this.useCase.execute({ purchaseId: req.params.id!, ...body }));
    } catch (err) {
      next(err);
    }
  };

  setCufe = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { cufe } = setCufeSchema.parse(req.body);
      await this.useCase.setCufe(req.params.id!, cufe);
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  };
}
