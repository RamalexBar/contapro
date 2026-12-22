import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { benefitSettlementController, payrollController, payrollBonusController, payrollNoveltyController } from "../payroll.container";

export const payrollRouter = Router();
payrollRouter.use(tenantContextMiddleware);

// Solo lectura para las empresas: los parametros legales son globales y los publica el panel de
// plataforma (payroll-platform.routes.ts).
payrollRouter.get("/payroll-parameters", requirePermission("payroll.read"), payrollController.listParameters);

// Configuracion de nomina de la empresa (exoneracion art. 114-1 E.T.): la cambia quien maneja los
// parametros legales (administrador o contador).
payrollRouter.get("/payroll-settings", requirePermission("payroll.read"), payrollController.getSettings);
payrollRouter.put("/payroll-settings", requirePermission("payroll.parameter.manage"), payrollController.updateSettings);

payrollRouter.post("/payrolls", requirePermission("payroll.create"), payrollController.create);
// "Nomina ya pagada": crea, aprueba y transmite de una vez, por eso pide payroll.approve.
payrollRouter.post("/payrolls/paid-entry", requirePermission("payroll.approve"), payrollController.registerPaidEntry);
payrollRouter.get("/payrolls", requirePermission("payroll.read"), payrollController.list);
payrollRouter.get("/payrolls/:id", requirePermission("payroll.read"), payrollController.getById);
// «Liquidar nomina» (como en Siigo): novedades de cada empleado y recalculo al momento.
payrollRouter.get("/payrolls/:id/novelties", requirePermission("payroll.read"), payrollNoveltyController.list);
payrollRouter.post("/payrolls/:id/novelties", requirePermission("payroll.calculate"), payrollNoveltyController.add);
payrollRouter.post("/payrolls/:id/employees", requirePermission("payroll.calculate"), payrollNoveltyController.changeEmployees);
payrollRouter.delete("/payrolls/:id/novelties/:source/:noveltyId", requirePermission("payroll.calculate"), payrollNoveltyController.remove);
payrollRouter.post("/payrolls/:id/calculate", requirePermission("payroll.calculate"), payrollController.calculate);
payrollRouter.post("/payrolls/:id/approve", requirePermission("payroll.approve"), payrollController.approve);
// Emitir (o reintentar) la nomina electronica del mes de esta nomina.
payrollRouter.post("/payrolls/:id/electronic-payroll", requirePermission("payroll.approve"), payrollController.issueElectronic);
payrollRouter.post("/payrolls/:id/pay", requirePermission("payroll.pay"), payrollController.pay);
payrollRouter.post("/payrolls/:id/reopen", requirePermission("payroll.approve"), payrollController.reopen);
payrollRouter.post("/payrolls/:id/payslips/email", requirePermission("payroll.approve"), payrollController.emailPayslips);

payrollRouter.get("/payslips/:id", requirePermission("payroll.read"), payrollController.getPayslip);
payrollRouter.get("/payslips/:id/pdf", requirePermission("payroll.read"), payrollController.getPayslipPdf);
payrollRouter.get(
  "/payslips/:id/whatsapp-deliveries",
  requirePermission("payroll.read"),
  payrollController.listPayslipWhatsAppDeliveries
);
payrollRouter.post(
  "/payslips/:id/whatsapp/resend",
  requirePermission("payroll.approve"),
  payrollController.resendPayslipWhatsApp
);

payrollRouter.post("/payroll-deductions", requirePermission("payroll.deduction.manage"), payrollController.createDeduction);
payrollRouter.get("/payroll-deductions", requirePermission("payroll.read"), payrollController.listDeductions);
payrollRouter.post(
  "/payroll-deductions/:id/cancel",
  requirePermission("payroll.deduction.manage"),
  payrollController.cancelDeduction
);

// Bonificaciones no salariales: las registra quien calcula la nomina (cambian su valor).
payrollRouter.post("/payroll-bonuses", requirePermission("payroll.calculate"), payrollBonusController.create);
payrollRouter.get("/payroll-bonuses", requirePermission("payroll.read"), payrollBonusController.list);
payrollRouter.post("/payroll-bonuses/:id/cancel", requirePermission("payroll.calculate"), payrollBonusController.cancel);

// Prestaciones sociales: prima semestral, consolidacion de cesantias y liquidacion del contrato.
// Calcular la vista previa usa el permiso de calcular nomina; confirmar (guarda y contabiliza), el de aprobar.
payrollRouter.post("/benefit-settlements/preview", requirePermission("payroll.calculate"), benefitSettlementController.preview);
payrollRouter.post("/benefit-settlements", requirePermission("payroll.approve"), benefitSettlementController.settle);
payrollRouter.get("/benefit-settlements", requirePermission("payroll.read"), benefitSettlementController.list);
payrollRouter.get("/benefit-settlements/:id/pdf", requirePermission("payroll.read"), benefitSettlementController.pdf);
