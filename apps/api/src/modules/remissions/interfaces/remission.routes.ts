import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { remissionController } from "../remissions.container";

// Reusa los permisos de ventas: una remision es una entrega de venta pendiente de factura.
export const remissionRouter = Router();
remissionRouter.use(tenantContextMiddleware);

remissionRouter.get("/remissions", requirePermission("sale.read"), remissionController.list);
remissionRouter.get("/remissions/:id", requirePermission("sale.read"), remissionController.get);
remissionRouter.post("/remissions", requirePermission("sale.create"), remissionController.create);
remissionRouter.post("/remissions/:id/cancel", requirePermission("sale.cancel"), remissionController.cancel);
