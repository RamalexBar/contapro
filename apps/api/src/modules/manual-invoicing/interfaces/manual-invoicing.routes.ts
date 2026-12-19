import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { manualInvoicingController } from "../manual-invoicing.container";

export const manualInvoicingRouter = Router();
manualInvoicingRouter.use(tenantContextMiddleware);

// Permisos reusados de pos/sale (conceptualmente "crear/ver un documento tipo venta", ver
// CLAUDE.md sobre reusar permisos existentes en vez de crear uno nuevo por feature).
manualInvoicingRouter.post("/manual-invoices", requirePermission("sale.create"), manualInvoicingController.create);
manualInvoicingRouter.post("/manual-invoices/extract-quote", requirePermission("sale.create"), manualInvoicingController.extractQuote);
manualInvoicingRouter.get("/manual-invoices", requirePermission("sale.read"), manualInvoicingController.list);
// Historial de Siigo: solo quien maneja la contabilidad (se amarra a los comprobantes ya importados).
manualInvoicingRouter.post("/manual-invoices/import-siigo", requirePermission("accounting.manage"), manualInvoicingController.importSiigo);
manualInvoicingRouter.get("/manual-invoices/:id", requirePermission("sale.read"), manualInvoicingController.get);
manualInvoicingRouter.post("/manual-invoices/:id/void", requirePermission("creditnote.create"), manualInvoicingController.void);
