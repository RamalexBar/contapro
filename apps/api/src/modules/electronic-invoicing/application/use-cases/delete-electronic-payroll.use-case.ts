import { env } from "../../../../config/env";
import { getTenantContext } from "../../../../shared/context/request-context";
import { decryptCredential } from "../../../../shared/crypto/credential-cipher";
import { ConflictError, NotFoundError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import type { IElectronicPayrollRepository } from "../../domain/electronic-payroll.repository";
import type { IThirdPartyInvoicingClient } from "../../domain/third-party-invoicing-client";

export interface DeleteElectronicPayrollResult {
  payrollNumber: string;
  adjustmentNumber: string;
  adjustmentCune: string;
}

/**
 * Nota de ajuste de ELIMINACION de nomina electronica (Res. DIAN 000013 de 2021): anula ante la DIAN
 * una nomina ya aceptada, por ejemplo si se emitio a un empleado equivocado o con datos errados.
 * Solo con Factus, que solo ofrece la de eliminacion (no la de reemplazo).
 *
 * Interactiva (un boton): a diferencia de la emision automatica, los errores se devuelven al usuario.
 */
export class DeleteElectronicPayrollUseCase {
  constructor(
    private readonly payrollRepo: IElectronicPayrollRepository,
    private readonly companyReader: ICompanyReader,
    private readonly providerClient: IThirdPartyInvoicingClient,
    private readonly audit: AuditService
  ) {}

  async execute(payrollDetailId: string, reason: string): Promise<DeleteElectronicPayrollResult> {
    const company = await this.companyReader.findByIdOrThrow(getTenantContext().companyId);
    if (company.electronicInvoicingProvider !== "FACTUS" || !company.factusCredentialsEncrypted) {
      throw new ValidationError("Las notas de ajuste de nomina solo estan disponibles con Factus como proveedor de facturacion electronica");
    }
    const doc = await this.payrollRepo.findByPayrollDetailId(payrollDetailId);
    if (!doc) throw new NotFoundError("Nomina electronica", payrollDetailId);
    if (doc.adjustedAt) throw new ConflictError(`La nomina electronica ${doc.fullNumber} ya fue eliminada con la nota ${doc.adjustmentNumber}`);
    if (doc.status !== "ACCEPTED") throw new ValidationError(`Solo se elimina una nomina electronica aceptada por la DIAN (${doc.fullNumber} esta ${doc.status})`);

    const referenceCode = `${doc.fullNumber}-ELI-${Date.now().toString(36)}`;
    const credentials = decryptCredential(company.factusCredentialsEncrypted, env.CREDENTIALS_ENCRYPTION_KEY);
    const result = await this.providerClient.submitPayrollDeletion(credentials, { payrollNumber: doc.fullNumber, referenceCode });

    if (result.status !== "ACCEPTED") {
      await this.audit.record({
        action: "ELECTRONIC_DOCUMENT_REJECTED",
        entityType: "PayrollDetail",
        entityId: payrollDetailId,
        description: `Nota de ajuste (eliminacion) de la nomina ${doc.fullNumber} rechazada por FACTUS: ${result.rejectionReason}`,
      });
      throw new ValidationError(`Factus rechazo la nota de ajuste: ${result.rejectionReason ?? "sin detalle"}`);
    }

    await this.payrollRepo.applyDeletion(doc.id, {
      adjustmentNumber: result.number,
      adjustmentCune: result.uniqueCode,
      adjustmentReferenceCode: referenceCode,
      adjustmentReason: reason,
      adjustmentXml: result.signedXmlContent,
    });
    await this.audit.record({
      action: "ELECTRONIC_PAYROLL_DELETED",
      entityType: "PayrollDetail",
      entityId: payrollDetailId,
      description: `Nomina electronica ${doc.fullNumber} (${doc.employeeName}) eliminada ante la DIAN con la nota de ajuste ${result.number}: ${reason}`,
      metadata: { payrollNumber: doc.fullNumber, adjustmentNumber: result.number, adjustmentCune: result.uniqueCode },
    });
    return { payrollNumber: doc.fullNumber, adjustmentNumber: result.number, adjustmentCune: result.uniqueCode };
  }
}
