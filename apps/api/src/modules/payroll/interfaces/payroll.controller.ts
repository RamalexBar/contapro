import type { RegisterPaidPayrollUseCase } from "../application/use-cases/register-paid-payroll.use-case";
import type { NextFunction, Request, Response } from "express";
import type { ListPayrollParametersUseCase } from "../application/use-cases/list-payroll-parameters.use-case";
import type { CreatePayrollUseCase } from "../application/use-cases/create-payroll.use-case";
import type { ListPayrollsUseCase } from "../application/use-cases/list-payrolls.use-case";
import type { CalculatePayrollUseCase } from "../application/use-cases/calculate-payroll.use-case";
import type { ApprovePayrollUseCase } from "../application/use-cases/approve-payroll.use-case";
import type { IssueElectronicPayrollUseCase } from "../application/use-cases/issue-electronic-payroll.use-case";
import type { PayPayrollUseCase } from "../application/use-cases/pay-payroll.use-case";
import type { CreatePayrollDeductionUseCase } from "../application/use-cases/create-payroll-deduction.use-case";
import type { ListPayrollDeductionsUseCase } from "../application/use-cases/list-payroll-deductions.use-case";
import type { CancelPayrollDeductionUseCase } from "../application/use-cases/cancel-payroll-deduction.use-case";
import type { UpdatePayrollSettingsUseCase } from "../application/use-cases/update-payroll-settings.use-case";
import type { SendPayslipWhatsAppUseCase } from "../application/use-cases/send-payslip-whatsapp.use-case";
import type { IWhatsAppDeliveryLogRepository } from "../../whatsapp/domain/whatsapp-delivery-log.repository";
import type { IPayrollRepository } from "../domain/payroll.repository";
import type { PayrollDeductionStatus } from "../domain/payroll-deduction.repository";
import type { IEmployeeRepository } from "../../employees/domain/employee.repository";
import type { ICompanyReader } from "../domain/company-reader.repository";
import { mapToPayslipPdfData } from "../application/payslip-data-mapper";
import { renderPayslipPdf } from "../infrastructure/pdfkit-payslip-renderer";
import { createPayrollDeductionSchema, createPayrollSchema, registerPaidPayrollSchema, updatePayrollSettingsSchema } from "./payroll.validators";
import { getTenantContext } from "../../../shared/context/request-context";
import { z } from "zod";

/** Correo opcional por empleado al enviar los desprendibles (vacio = no se le envia). */
const sendPayslipsEmailSchema = z.object({
  recipients: z
    .array(z.object({ employeeId: z.string().uuid(), email: z.union([z.string().trim().email("Correo invalido"), z.literal(""), z.null()]) }))
    .optional(),
});
import type { ReopenPayrollUseCase } from "../application/use-cases/reopen-payroll.use-case";
import type { SendPayslipsEmailUseCase } from "../application/use-cases/send-payslips-email.use-case";

export class PayrollController {
  constructor(
    private readonly payrollRepo: IPayrollRepository,
    private readonly employeeRepo: IEmployeeRepository,
    private readonly companyReader: ICompanyReader,
    private readonly listParametersUseCase: ListPayrollParametersUseCase,
    private readonly createPayrollUseCase: CreatePayrollUseCase,
    private readonly listPayrollsUseCase: ListPayrollsUseCase,
    private readonly calculatePayrollUseCase: CalculatePayrollUseCase,
    private readonly approvePayrollUseCase: ApprovePayrollUseCase,
    private readonly payPayrollUseCase: PayPayrollUseCase,
    private readonly createDeductionUseCase: CreatePayrollDeductionUseCase,
    private readonly listDeductionsUseCase: ListPayrollDeductionsUseCase,
    private readonly cancelDeductionUseCase: CancelPayrollDeductionUseCase,
    private readonly whatsAppDeliveryLogRepo: IWhatsAppDeliveryLogRepository,
    private readonly sendPayslipWhatsAppUseCase: SendPayslipWhatsAppUseCase,
    private readonly payrollSettingsUseCase: UpdatePayrollSettingsUseCase,
    private readonly issueElectronicPayrollUseCase: IssueElectronicPayrollUseCase,
    private readonly registerPaidPayrollUseCase: RegisterPaidPayrollUseCase,
    private readonly reopenPayrollUseCase: ReopenPayrollUseCase,
    private readonly sendPayslipsEmailUseCase: SendPayslipsEmailUseCase
  ) {}

  /** "Editar nomina": deshace la aprobacion (si no se pago ni se envio a la DIAN). */
  reopen = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.reopenPayrollUseCase.execute(req.params.id!));
    } catch (err) {
      next(err);
    }
  };

  /** Envia a cada empleado su desprendible por correo. */
  emailPayslips = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = sendPayslipsEmailSchema.parse(req.body ?? {});
      res.json(await this.sendPayslipsEmailUseCase.execute(req.params.id!, body.recipients));
    } catch (err) {
      next(err);
    }
  };

  getSettings = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.payrollSettingsUseCase.get(getTenantContext().companyId));
    } catch (err) {
      next(err);
    }
  };

  updateSettings = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updatePayrollSettingsSchema.parse(req.body);
      res.json(await this.payrollSettingsUseCase.execute(getTenantContext().companyId, body));
    } catch (err) {
      next(err);
    }
  };

  listParameters = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listParametersUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createPayrollSchema.parse(req.body);
      res.status(201).json(await this.createPayrollUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  list = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const year = typeof req.query.year === "string" ? Number(req.query.year) : undefined;
      const branchId = typeof req.query.branchId === "string" ? req.query.branchId : undefined;
      res.json({ data: await this.listPayrollsUseCase.execute({ year, branchId }) });
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.payrollRepo.findWithDetailsOrThrow(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  getPayslip = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.payrollRepo.findPayslipByIdOrThrow(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  getPayslipPdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payslip = await this.payrollRepo.findPayslipByIdOrThrow(req.params.id);
      const employeeId = (payslip.summaryJson as { employeeId: string }).employeeId;
      const [employee, company] = await Promise.all([
        this.employeeRepo.findByIdOrThrow(employeeId),
        this.companyReader.findByIdOrThrow(getTenantContext().companyId),
      ]);
      const pdf = await renderPayslipPdf(mapToPayslipPdfData(payslip, employee, company));
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  calculate = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.calculatePayrollUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  registerPaidEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.status(201).json(await this.registerPaidPayrollUseCase.execute(registerPaidPayrollSchema.parse(req.body)));
    } catch (err) {
      next(err);
    }
  };

  issueElectronic = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.issueElectronicPayrollUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  approve = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.approvePayrollUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  pay = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.payPayrollUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  createDeduction = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createPayrollDeductionSchema.parse(req.body);
      res.status(201).json(await this.createDeductionUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  listDeductions = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const employeeId = typeof req.query.employeeId === "string" ? req.query.employeeId : undefined;
      const status = typeof req.query.status === "string" ? (req.query.status as PayrollDeductionStatus) : undefined;
      res.json({ data: await this.listDeductionsUseCase.execute({ employeeId, status }) });
    } catch (err) {
      next(err);
    }
  };

  cancelDeduction = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.cancelDeductionUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  // ---- Envio del desprendible por WhatsApp (item 41 de docs/ALCANCE.md), ver
  // application/use-cases/send-payslip-whatsapp.use-case.ts. ----

  listPayslipWhatsAppDeliveries = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deliveries = await this.whatsAppDeliveryLogRepo.list({
        companyId: getTenantContext().companyId,
        messageType: "PAYSLIP",
        referenceId: req.params.id,
      });
      res.json({ data: deliveries });
    } catch (err) {
      next(err);
    }
  };

  resendPayslipWhatsApp = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payslip = await this.payrollRepo.findPayslipByIdOrThrow(req.params.id);
      const employeeId = (payslip.summaryJson as { employeeId: string }).employeeId;
      await this.sendPayslipWhatsAppUseCase.execute({ payslipId: payslip.id, employeeId });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };
}
