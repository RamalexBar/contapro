import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { ReviewDianReceivedUseCase } from "../application/use-cases/review-dian-received.use-case";

// La hoja llega tal cual la lee el navegador del Excel de la DIAN (filas x celdas).
const bodySchema = z.object({ rows: z.array(z.array(z.unknown())).max(5100) });

/** POST /purchases/dian-received/review: cruza "Documentos recibidos" de la DIAN con lo ya causado. */
export class DianReceivedController {
  constructor(private readonly useCase: ReviewDianReceivedUseCase) {}

  review = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { rows } = bodySchema.parse(req.body);
      res.json(await this.useCase.execute(rows));
    } catch (err) {
      next(err);
    }
  };
}
