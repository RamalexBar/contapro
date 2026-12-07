import { env } from "../../../../config/env";
import { ConflictError, NotFoundError, ValidationError } from "../../../../shared/errors/app-error";
import { getTenantContext } from "../../../../shared/context/request-context";
import { decryptCredential } from "../../../../shared/crypto/credential-cipher";
import type { AuditService } from "../../../audit/application/audit.service";
import type { ICustomerRepository } from "../../../customers/domain/customer.repository";
import type { ICertificateLoader } from "../../domain/certificate-loader";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import type { IElectronicInvoiceRepository } from "../../domain/electronic-invoice.repository";
import type { IThirdPartyInvoicingClient } from "../../domain/third-party-invoicing-client";
import type { IXmlSigner } from "../../domain/xml-signer";
import { signAndQueueElectronicDocument } from "../sign-and-queue-electronic-document";
import { extractUblDocument } from "../xml-document-extractor";
import { applyLineDescriptionFixes, type LineDescriptionFix } from "../line-description-fixes";

/**
 * Recuperacion manual para una factura que quedo GENERADA-sin-firmar (fallo la firma o la
 * llamada al proveedor) o REJECTED. En modo DIRECT re-arma la firma y la deja en
 * PENDING_SUBMISSION para que el poller la retome. En modo FACTUS (ver README del modulo,
 * seccion "Proveedor tecnologico") reintenta el envio al proveedor directamente aqui -- ese
 * camino es sincrono (sin poller), asi que no hay "quien habla con la DIAN" que reusar como en
 * el flujo DIRECT.
 */
function netUnitPrice(line: { quantity?: string; unitPrice?: string; taxAmount?: string; total: string }): number {
  const quantity = Number(line.quantity ?? 1) || 1;
  const net = Number(line.total) - Number(line.taxAmount ?? 0);
  return net > 0 ? Math.round((net / quantity) * 10000) / 10000 : Number(line.unitPrice ?? 0);
}

export class ResubmitElectronicInvoiceUseCase {
  constructor(
    private readonly invoiceRepo: IElectronicInvoiceRepository,
    private readonly certificateLoader: ICertificateLoader,
    private readonly xmlSigner: IXmlSigner,
    private readonly audit: AuditService,
    private readonly companyReader: ICompanyReader,
    private readonly factusClient: IThirdPartyInvoicingClient,
    private readonly customerRepo: ICustomerRepository
  ) {}

  /** `descriptionFixes`: descripciones acortadas/corregidas (p. ej. Factus rechazo por mas de 250
   * caracteres). Solo para facturas manuales via Factus: el XML local no se reescribe, se envia lo
   * corregido y, al aceptarse, el XML firmado de Factus queda como el del documento. */
  async execute(
    query: { type: "sale"; id: string } | { type: "manual"; id: string },
    descriptionFixes: LineDescriptionFix[] = []
  ): Promise<void> {
    const invoice =
      query.type === "sale" ? await this.invoiceRepo.findBySaleId(query.id) : await this.invoiceRepo.findByManualInvoiceId(query.id);
    if (!invoice) throw new NotFoundError("ElectronicInvoice", query.id);

    const entityType = invoice.saleId ? "Sale" : "ManualInvoice";
    const entityId = (invoice.saleId ?? invoice.manualInvoiceId) as string;

    if (invoice.status === "ACCEPTED" || invoice.status === "PENDING_SUBMISSION") {
      throw new ConflictError(`La factura ${invoice.fullNumber} ya esta ${invoice.status.toLowerCase()}, nada que reenviar`);
    }

    const company = await this.companyReader.findByIdOrThrow(getTenantContext().companyId);
    if (descriptionFixes.length > 0 && (query.type !== "manual" || company.electronicInvoicingProvider !== "FACTUS")) {
      throw new ValidationError("Corregir descripciones al reenviar solo aplica a facturas de «Factura electrónica» enviadas por Factus");
    }

    if (company.electronicInvoicingProvider === "FACTUS") {
      if (!company.factusCredentialsEncrypted) {
        throw new ValidationError("Esta empresa usa el proveedor FACTUS pero no tiene credenciales cargadas");
      }
      // Las lineas y totales salen del xmlContent local (no se guardan aparte). Los datos de contacto
      // y municipio del comprador se leen del cliente actual de la venta: si Factus rechazo por un
      // dato del cliente, se corrige el cliente y se reenvia desde aqui.
      const extracted = extractUblDocument(invoice.xmlContent);
      const lines = applyLineDescriptionFixes(extracted.lines, descriptionFixes);
      const source = await this.invoiceRepo.findSourceBillingInfo(invoice);
      const customer = source.customerId ? await this.customerRepo.findByIdOrThrow(source.customerId) : null;
      const token = decryptCredential(company.factusCredentialsEncrypted, env.CREDENTIALS_ENCRYPTION_KEY);
      const result = await this.factusClient.submitInvoice(token, {
        resolutionNumber: invoice.resolutionNumber,
        prefix: invoice.prefix,
        documentNumber: invoice.number,
        issueDate: invoice.issueDate,
        subtotal: Number(extracted.subtotal ?? 0),
        taxTotal: Number(extracted.taxAmount ?? 0),
        total: Number(extracted.total ?? 0),
        customer: {
          documentType: extracted.customer.documentType ?? "",
          documentNumber: extracted.customer.documentNumber,
          name: extracted.customer.name,
          email: customer?.email ?? null,
          phone: customer?.phone ?? null,
          address: customer?.address ?? null,
          postalCode: customer?.dianPostalCode ?? null,
          countryId: customer?.dianCountryId ?? null,
          cityId: customer?.dianCityId ?? customer?.municipalityCode ?? null,
          identityDocumentId: customer?.dianIdentityDocumentId ?? null,
          typeOrganizationId: customer?.dianTypeOrganizationId ?? null,
          taxRegimeId: customer?.dianTaxRegimeId ?? null,
          taxLevelId: customer?.dianTaxLevelId ?? null,
        },
        lines: lines.map((line) => ({
          description: line.description,
          code: "ITEM",
          quantity: Number(line.quantity ?? 1),
          // El XML local guarda el precio antes del descuento y el total de la linea con IVA: el
          // precio neto (total - IVA) / cantidad ya incluye el descuento, sin tener que enviarlo aparte.
          unitPrice: netUnitPrice(line),
          // Sin esto la factura reenviada salia sin IVA.
          taxPercent: Number(line.taxPercent ?? 0),
          taxAmount: Number(line.taxAmount ?? 0),
          lineTotal: Number(line.total),
        })),
        payments: source.payments,
        dueDate: source.dueDate,
        withholdings: source.withholdings,
        observation: source.observation,
      });
      await this.invoiceRepo.applyThirdPartySubmissionResult(invoice.id, result);
      if (result.status === "ACCEPTED" && descriptionFixes.length > 0 && invoice.manualInvoiceId) {
        await this.invoiceRepo.renameManualInvoiceItems(invoice.manualInvoiceId, descriptionFixes);
      }
      return;
    }

    if (!env.DIAN_CERTIFICATE_PATH) {
      throw new ValidationError("No hay un certificado DIAN configurado (DIAN_CERTIFICATE_PATH)");
    }

    await signAndQueueElectronicDocument({
      certificateLoader: this.certificateLoader,
      xmlSigner: this.xmlSigner,
      submissionRepo: this.invoiceRepo,
      audit: this.audit,
      certificatePath: env.DIAN_CERTIFICATE_PATH,
      certificatePassword: env.DIAN_CERTIFICATE_PASSWORD,
      documentId: invoice.id,
      entityType,
      sourceEntityId: entityId,
      fullNumber: invoice.fullNumber,
      unsignedXml: invoice.xmlContent,
      signingFailedAction: "ELECTRONIC_INVOICE_SIGNING_FAILED",
      documentLabel: "la factura electronica",
    });
  }
}
