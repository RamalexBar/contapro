import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { suppliersController, siigoPurchasesController, dianReceivedController } from "../suppliers.container";

export const suppliersRouter = Router();
suppliersRouter.use(tenantContextMiddleware);

suppliersRouter.get("/suppliers", requirePermission("suppliers.read"), suppliersController.listSuppliers);
suppliersRouter.post("/suppliers", requirePermission("suppliers.manage"), suppliersController.createSupplier);
suppliersRouter.patch("/suppliers/:id", requirePermission("suppliers.manage"), suppliersController.updateSupplier);

suppliersRouter.post("/purchases", requirePermission("suppliers.manage"), suppliersController.createPurchase);
suppliersRouter.post("/purchases/preview-entry", requirePermission("suppliers.manage"), suppliersController.previewPurchaseEntry);
suppliersRouter.post("/purchases/import-siigo", requirePermission("suppliers.manage"), siigoPurchasesController.import);
suppliersRouter.post("/purchases/dian-received/review", requirePermission("suppliers.manage"), dianReceivedController.review);
suppliersRouter.post("/purchases/extract", requirePermission("suppliers.manage"), suppliersController.extractPurchaseInvoice);
suppliersRouter.get("/purchases", requirePermission("suppliers.read"), suppliersController.listPurchases);
suppliersRouter.post("/purchases/:id/cancel", requirePermission("suppliers.manage"), suppliersController.cancelPurchase);

suppliersRouter.post("/purchase-orders", requirePermission("suppliers.manage"), suppliersController.createPurchaseOrder);
suppliersRouter.get("/purchase-orders", requirePermission("suppliers.read"), suppliersController.listPurchaseOrders);
suppliersRouter.get("/purchase-orders/:id", requirePermission("suppliers.read"), suppliersController.getPurchaseOrder);
suppliersRouter.get("/purchase-orders/:id/pdf", requirePermission("suppliers.read"), suppliersController.getPurchaseOrderPdf);
suppliersRouter.post("/purchase-orders/:id/send", requirePermission("suppliers.manage"), suppliersController.sendPurchaseOrder);

suppliersRouter.post("/goods-receipts", requirePermission("suppliers.manage"), suppliersController.receiveGoods);
suppliersRouter.get("/goods-receipts", requirePermission("suppliers.read"), suppliersController.listGoodsReceipts);
suppliersRouter.get("/goods-receipts/:id", requirePermission("suppliers.read"), suppliersController.getGoodsReceipt);

suppliersRouter.get("/accounts-payable", requirePermission("suppliers.read"), suppliersController.listAccountsPayable);
suppliersRouter.post("/accounts-payable/:id/payments", requirePermission("suppliers.manage"), suppliersController.registerSupplierPayment);
suppliersRouter.get("/supplier-payments", requirePermission("suppliers.read"), suppliersController.listSupplierPayments);
suppliersRouter.get("/supplier-payments/:id/pdf", requirePermission("suppliers.read"), suppliersController.getSupplierPaymentPdf);
