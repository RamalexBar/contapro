import { getTenantContext } from "../../../../shared/context/request-context";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IEmployeeRepository } from "../../../employees/domain/employee.repository";
import type { IInvoiceEmailSender } from "../../../electronic-invoicing/domain/invoice-email-sender.port";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import type { IPayrollRepository } from "../../domain/payroll.repository";
import { mapToPayslipPdfData, type PayslipPdfData } from "../payslip-data-mapper";

export interface SendPayslipsEmailResult {
  sent: string[];
  /** Empleados sin correo registrado (no hay a quien enviar). */
  withoutEmail: string[];
  failed: Array<{ name: string; error: string }>;
}

const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Envia por correo el desprendible (PDF) de cada empleado de un periodo calculado/aprobado/pagado
 * -- reusa el mismo envio por Resend de las facturas (IInvoiceEmailSender). Un correo por
 * empleado, solo con su propio desprendible. Si uno falla, sigue con los demas y lo reporta.
 */
export class SendPayslipsEmailUseCase {
  constructor(
    private readonly payrollRepo: IPayrollRepository,
    private readonly employeeRepo: IEmployeeRepository,
    private readonly companyReader: ICompanyReader,
    private readonly emailSender: IInvoiceEmailSender,
    private readonly renderPdf: (data: PayslipPdfData) => Promise<Buffer>,
    private readonly audit: AuditService
  ) {}

  /**
   * `recipients`: el correo que el usuario escribio para cada empleado al enviar (opcional). Si se
   * manda la lista, solo se envia a los que tienen correo en ella; vacio = a ese no se le envia.
   * Sin lista, se usa el correo guardado en Empleados.
   */
  async execute(payrollId: string, recipients?: Array<{ employeeId: string; email: string | null }>): Promise<SendPayslipsEmailResult> {
    const chosen = recipients ? new Map(recipients.map((r) => [r.employeeId, r.email?.trim() || null])) : null;
    const payroll = await this.payrollRepo.findWithDetailsOrThrow(payrollId);
    const company = await this.companyReader.findByIdOrThrow(getTenantContext().companyId);
    const result: SendPayslipsEmailResult = { sent: [], withoutEmail: [], failed: [] };

    for (const detail of payroll.details) {
      if (!detail.payslip) continue;
      const employee = await this.employeeRepo.findByIdOrThrow(detail.employeeId);
      const name = `${employee.firstName} ${employee.lastName}`.trim();
      const email = chosen ? (chosen.get(detail.employeeId) ?? null) : employee.email;
      if (!email) {
        result.withoutEmail.push(name);
        continue;
      }
      try {
        const payslip = await this.payrollRepo.findPayslipByIdOrThrow(detail.payslip.id);
        const pdf = await this.renderPdf(mapToPayslipPdfData(payslip, employee, company));
        await this.emailSender.send({
          to: [email],
          replyTo: null,
          subject: `Desprendible de pago - ${company.name}`,
          html: `<p>Hola ${escapeHtml(employee.firstName)},</p><p>Adjunto encontrara su desprendible de pago de nomina de <b>${escapeHtml(
            company.name
          )}</b>.</p><p>Cualquier duda, comuniquese con la empresa.</p>`,
          attachments: [{ filename: `desprendible-${employee.documentNumber}.pdf`, content: pdf }],
        });
        result.sent.push(name);
        await this.audit.record({
          action: "PAYSLIP_EMAIL_SENT",
          entityType: "PayslipDocument",
          entityId: detail.payslip.id,
          description: `Desprendible enviado por correo a ${name} (${email})`,
        });
      } catch (err) {
        result.failed.push({ name, error: (err as Error).message });
      }
    }
    return result;
  }
}
