import { Router, type NextFunction, type Request, type Response } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { hasPermission } from "../../../shared/context/request-context";
import { ForbiddenError } from "../../../shared/errors/app-error";
import { pendingSupportController } from "../pending-supports.container";

/** Quien registra compras o quien registra gastos (el soporte termina en uno de los dos). */
function requireAny(...codes: string[]) {
  return (_req: Request, _res: Response, next: NextFunction) =>
    codes.some((c) => hasPermission(c)) ? next() : next(new ForbiddenError());
}
const read = requireAny("suppliers.read", "expense.read");
const manage = requireAny("suppliers.manage", "expense.manage");

export const pendingSupportRouter = Router();
pendingSupportRouter.use(tenantContextMiddleware);

pendingSupportRouter.get("/pending-supports", read, pendingSupportController.list);
pendingSupportRouter.get("/pending-supports/:id/file", read, pendingSupportController.file);
pendingSupportRouter.post("/pending-supports", manage, pendingSupportController.upload);
pendingSupportRouter.post("/pending-supports/:id/post", manage, pendingSupportController.post);
pendingSupportRouter.post("/pending-supports/:id/discard", manage, pendingSupportController.discard);
