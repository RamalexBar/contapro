import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { salesReportController } from "../sales-report.container";

export const salesReportRouter = Router();
salesReportRouter.use(tenantContextMiddleware);

// Solo ventas (sin costos ni utilidad): basta sale.read, como la lista de facturas emitidas.
salesReportRouter.get("/reports/sales", requirePermission("sale.read"), salesReportController.get);
