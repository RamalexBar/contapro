import { getTenantContext } from "../../../../shared/context/request-context";
import { AppError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import { findResolutionForFullNumber, mapInvoiceToRideData, type RideDocumentData } from "../ride-data-mapper";
import { renderRidePdf } from "../../infrastructure/pdfkit-ride-renderer";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import type { IInvoiceEmailSender } from "../../domain/invoice-email-sender.port";
import type { IInvoiceNumberingResolutionRepository } from "../../domain/invoice-numbering-resolution.repository";
import type { GetElectronicInvoiceQuery, GetElectronicInvoiceUseCase } from "./get-electronic-invoice.use-case";

/** Tope de destinatarios por envio (cliente + pagaduria + contador + ... sobra con esto). */
export const MAX_INVOICE_EMAIL_RECIPIENTS = 10;

export interface SendInvoiceEmailInput {
  invoice: GetElectronicInvoiceQuery;
  emails: string[];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Quita espacios, pasa a minusculas y elimina repetidos; lanza si alguno no parece un correo. */
export function normalizeEmailList(emails: string[]): string[] {
  const unique = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  const invalid = unique.filter((e) => !EMAIL_PATTERN.test(e));
  if (invalid.length > 0) throw new ValidationError(`Correo no valido: ${invalid.join(", ")}`);
  return unique;
}

/**
 * Envia la factura electronica (PDF + XML firmado) por correo a los destinatarios que elige el
 * usuario: pagaduria, contador, etc. El correo principal del cliente ya lo recibe del proveedor
 * tecnologico (Factus) al emitir; esto es para las copias y para reenviar. Solo facturas
 * aceptadas por la DIAN. A diferencia del envio por WhatsApp (mejor esfuerzo), aqui el usuario
 * espera el resultado, asi que un fallo se audita y se devuelve como error.
 */
export class SendInvoiceEmailUseCase {
  constructor(
    private readonly getInvoiceUseCase: GetElectronicInvoiceUseCase,
    private readonly companyReader: ICompanyReader,
    private readonly numberingResolutionRepo: IInvoiceNumberingResolutionRepository,
    private readonly sender: IInvoiceEmailSender,
    private readonly audit: AuditService,
    private readonly renderPdf: (data: RideDocumentData) => Promise<Buffer> = renderRidePdf
  ) {}

  async execute(input: SendInvoiceEmailInput): Promise<{ sentTo: string[] }> {
    const emails = normalizeEmailList(input.emails);
    if (emails.length === 0) throw new ValidationError("Escriba al menos un correo");
    if (emails.length > MAX_INVOICE_EMAIL_RECIPIENTS) {
      throw new ValidationError(`Maximo ${MAX_INVOICE_EMAIL_RECIPIENTS} correos por envio`);
    }

    const invoice = await this.getInvoiceUseCase.execute(input.invoice);
    if (invoice.status !== "ACCEPTED") {
      throw new ValidationError("Solo se pueden enviar por correo facturas aceptadas por la DIAN");
    }

    const [company, resolutions] = await Promise.all([
      this.companyReader.findByIdOrThrow(getTenantContext().companyId),
      this.numberingResolutionRepo.list(),
    ]);
    const rideData = mapInvoiceToRideData(invoice, company, findResolutionForFullNumber(resolutions, "FACTURA_VENTA", invoice.fullNumber));
    const fullNumber = rideData.fullNumber;
    const pdf = await this.renderPdf(rideData);
    const xml = invoice.signedXmlContent ?? invoice.xmlContent;

    const entityType = input.invoice.type === "manual" ? "ManualInvoice" : "Sale";
    try {
      await this.sender.send({
        to: emails,
        replyTo: company.email || null,
        subject: `Factura electronica ${fullNumber} de ${company.legalName}`,
        html: buildHtml(company.legalName, fullNumber),
        attachments: [
          { filename: `factura-${fullNumber}.pdf`, content: pdf },
          { filename: `factura-${fullNumber}.xml`, content: Buffer.from(xml, "utf8") },
        ],
      });
    } catch (err) {
      await this.audit.record({
        action: "ELECTRONIC_INVOICE_EMAIL_FAILED",
        entityType,
        entityId: input.invoice.id,
        description: `No se pudo enviar la factura ${fullNumber} a ${emails.join(", ")}: ${(err as Error).message}`,
      });
      // Mensaje claro para el usuario (no el «Error interno» generico); el detalle queda en la auditoria.
      throw new AppError(
        "No se pudo enviar el correo en este momento. Intente de nuevo en unos minutos; si sigue pasando, avise al equipo de Contapro.",
        502,
        "EMAIL_UNAVAILABLE"
      );
    }

    await this.audit.record({
      action: "ELECTRONIC_INVOICE_EMAILED",
      entityType,
      entityId: input.invoice.id,
      description: `Factura ${fullNumber} enviada por correo a ${emails.join(", ")}`,
    });
    return { sentTo: emails };
  }
}

function buildHtml(legalName: string, fullNumber: string): string {
  const name = escapeHtml(legalName);
  return `
    <p>Buen dia,</p>
    <p>Adjuntamos la factura electronica <strong>${escapeHtml(fullNumber)}</strong> emitida por <strong>${name}</strong>, en PDF y en XML (el archivo XML es la factura valida ante la DIAN).</p>
    <p>Si tiene alguna pregunta, puede responder a este correo.</p>
    <p>Cordialmente,<br>${name}</p>
  `.trim();
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
