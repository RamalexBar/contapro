import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { getTenantContext } from "../../../shared/context/request-context";
import type { ImportSiigoPurchasesUseCase } from "../application/use-cases/import-siigo-purchases.use-case";

/** POST /purchases/import-siigo: compras y pagos historicos de Siigo desde los comprobantes ya importados. */
export class SiigoPurchasesController {
  constructor(private readonly useCase: ImportSiigoPurchasesUseCase) {}

  import = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { dryRun } = z.object({ dryRun: z.boolean() }).parse(req.body);
      res.json(await this.useCase.execute({ dryRun }, { userId: getTenantContext().userId }));
    } catch (err) {
      next(err);
    }
  };
}
