import { env } from "../../../../config/env";
import { decryptCredential } from "../../../../shared/crypto/credential-cipher";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { ICompanyReader } from "../../domain/company-reader.repository";
import {
  nextRadianEvents,
  RADIAN_EVENT_LABEL,
  type IRadianClient,
  type IRadianEventStore,
  type RadianEventCode,
  type RadianEventResult,
  type RadianPerson,
} from "../../domain/radian";

const CUFE = /^[0-9a-f]{40,200}$/;

/**
 * Envia un evento RADIAN (acuse, recibo del bien, aceptacion o reclamo) sobre la factura de un proveedor, a traves
 * del proveedor tecnologico de la empresa (hoy solo Factus). Valida el orden que exige la DIAN antes de llamar al
 * proveedor y guarda el resultado (aceptado o rechazado con su motivo) aunque la DIAN lo rechace.
 */
export class SendRadianEventUseCase {
  constructor(
    private readonly store: IRadianEventStore,
    private readonly companyReader: Pick<ICompanyReader, "findByIdOrThrow">,
    private readonly client: IRadianClient,
    private readonly audit: AuditService
  ) {}

  async execute(input: { purchaseId: string; eventCode: RadianEventCode; person: RadianPerson; claimConceptCode?: string }): Promise<RadianEventResult> {
    const ctx = getTenantContext();
    const purchase = await this.store.findPurchaseOrThrow(input.purchaseId);
    if (purchase.status === "CANCELLED") throw new ValidationError("La compra está anulada");
    if (!purchase.cufe) throw new ValidationError("La compra no tiene CUFE: impórtela desde el XML de la factura o escriba el CUFE");
    const allowed = nextRadianEvents(purchase.events);
    if (!allowed.includes(input.eventCode)) {
      throw new ValidationError(
        allowed.length === 0
          ? `La factura ${purchase.invoiceNumber} ya fue aceptada o reclamada: no admite más eventos`
          : `Primero debe enviar: ${allowed.map((c) => RADIAN_EVENT_LABEL[c]).join(" o ")}`
      );
    }
    if (input.eventCode === "031" && !input.claimConceptCode) throw new ValidationError("El reclamo necesita el concepto del reclamo");

    const company = await this.companyReader.findByIdOrThrow(ctx.companyId);
    if (company.electronicInvoicingProvider !== "FACTUS") {
      throw new ValidationError("Los eventos RADIAN se envían por el proveedor tecnológico Factus: actívelo en Integraciones");
    }
    if (!company.factusCredentialsEncrypted) throw new ValidationError("La empresa usa Factus pero no tiene sus credenciales cargadas");

    const credentials = decryptCredential(company.factusCredentialsEncrypted, env.CREDENTIALS_ENCRYPTION_KEY);
    const result = await this.client.sendEvent(credentials, {
      cufe: purchase.cufe,
      eventCode: input.eventCode,
      person: input.person,
      claimConceptCode: input.claimConceptCode,
    });

    await this.store.saveEvent({
      purchaseId: purchase.id,
      eventCode: input.eventCode,
      status: result.status,
      message: result.message,
      claimConceptCode: input.claimConceptCode ?? null,
      personJson: JSON.stringify(input.person),
      rawResponse: result.rawResponse.slice(0, 20_000),
      createdByUserId: ctx.userId,
    });
    await this.audit.record({
      action: "RADIAN_EVENT_SENT",
      entityType: "Purchase",
      entityId: purchase.id,
      description: `${RADIAN_EVENT_LABEL[input.eventCode]} (${input.eventCode}) de la factura ${purchase.invoiceNumber}: ${
        result.status === "ACCEPTED" ? "aceptado por la DIAN" : `rechazado (${result.message ?? "sin motivo"})`
      }`,
    });
    return result;
  }

  /** CUFE digitado a mano para una compra registrada sin el XML. */
  async setCufe(purchaseId: string, cufe: string): Promise<void> {
    const value = cufe.trim().toLowerCase();
    if (!CUFE.test(value)) throw new ValidationError("CUFE inválido: son 96 caracteres hexadecimales");
    const purchase = await this.store.findPurchaseOrThrow(purchaseId);
    if (purchase.events.some((e) => e.status === "ACCEPTED")) throw new ValidationError("La factura ya tiene eventos aceptados: el CUFE no se puede cambiar");
    await this.store.setCufe(purchaseId, value);
    await this.audit.record({
      action: "PURCHASE_CUFE_SET",
      entityType: "Purchase",
      entityId: purchaseId,
      description: `CUFE registrado para la factura ${purchase.invoiceNumber}`,
    });
  }
}
