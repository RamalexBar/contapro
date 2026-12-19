import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { endOfDayInBogota, startOfDayInBogota } from "@erp/shared-utils";
import { ValidationError } from "../../../shared/errors/app-error";
import type { OfficialBooksService } from "../application/official-books.service";

const querySchema = z.object({
  book: z.enum(["mayor", "diario", "inventarios", "patrimonio"]),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  level: z.enum(["0", "1", "2", "4", "6"]).default("4"),
  branchId: z.string().uuid().optional(),
});

/** GET /reports/official-books: Libro Mayor y Balances, Libro Diario, Inventarios y Balances, Cambios en el patrimonio. */
export class OfficialBooksController {
  constructor(private readonly service: OfficialBooksService) {}

  get = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = querySchema.parse(req.query);
      const from = startOfDayInBogota(q.from);
      const to = endOfDayInBogota(q.to);
      if (from > to) throw new ValidationError("La fecha inicial debe ser anterior o igual a la final");
      res.json(await this.service.get({ book: q.book, from, to, level: Number(q.level) as 0 | 1 | 2 | 4 | 6, branchId: q.branchId }));
    } catch (err) {
      next(err);
    }
  };
}
