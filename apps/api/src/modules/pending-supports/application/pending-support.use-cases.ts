import { ConflictError, NotFoundError, ValidationError } from "../../../shared/errors/app-error";
import { getTenantContext } from "../../../shared/context/request-context";
import type { AuditService } from "../../audit/application/audit.service";
import type {
  IPendingSupportRepository,
  PendingSupportDocumentType,
  PendingSupportRecord,
  PendingSupportStatus,
} from "../domain/pending-support.repository";

export const ACCEPTED_SUPPORT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/xml", "application/xml"];
export const MAX_SUPPORT_BYTES = 10 * 1024 * 1024;

/**
 * Soporte por legalizar (como en Siigo): se sube la foto/PDF del soporte de una compra o gasto y
 * queda "Sin causar" hasta que alguien registra la compra o el gasto con el (queda "Causado",
 * enlazado al documento) o lo descarta.
 */
export class PendingSupportUseCases {
  constructor(
    private readonly repo: IPendingSupportRepository,
    private readonly audit: Pick<AuditService, "record">
  ) {}

  async upload(input: { fileName: string; mimeType: string; data: Buffer; note?: string }): Promise<PendingSupportRecord> {
    if (!ACCEPTED_SUPPORT_TYPES.includes(input.mimeType)) throw new ValidationError("El soporte debe ser una imagen, un PDF o un XML.");
    if (input.data.length === 0) throw new ValidationError("El archivo está vacío.");
    if (input.data.length > MAX_SUPPORT_BYTES) throw new ValidationError("El archivo supera 10 MB.");
    const support = await this.repo.create({
      fileName: input.fileName.trim().slice(0, 200) || "soporte",
      mimeType: input.mimeType,
      data: input.data,
      note: input.note?.trim() || null,
      uploadedById: getTenantContext().userId,
    });
    await this.audit.record({ action: "SUPPORT_UPLOADED", entityType: "PendingSupport", entityId: support.id, description: `Soporte por legalizar ${support.fileName}` });
    return support;
  }

  list(status?: PendingSupportStatus): Promise<PendingSupportRecord[]> {
    return this.repo.list({ status });
  }

  async file(id: string) {
    const file = await this.repo.readFile(id);
    if (!file) throw new NotFoundError("PendingSupport", id);
    return file;
  }

  /** Marca el soporte como causado con el documento (compra o gasto) que se registro con el. */
  async post(id: string, input: { documentType: PendingSupportDocumentType; documentId: string; documentLabel: string }) {
    const support = await this.pending(id);
    if (!(await this.repo.resolve(id, { status: "POSTED", ...input }))) throw new ConflictError("Este soporte ya fue causado o descartado.");
    await this.audit.record({
      action: "SUPPORT_POSTED",
      entityType: "PendingSupport",
      entityId: id,
      description: `Soporte ${support.fileName} causado como ${input.documentType === "PURCHASE" ? "compra" : "gasto"} ${input.documentLabel}`,
    });
  }

  async discard(id: string) {
    const support = await this.pending(id);
    if (!(await this.repo.resolve(id, { status: "DISCARDED" }))) throw new ConflictError("Este soporte ya fue causado o descartado.");
    await this.audit.record({ action: "SUPPORT_DISCARDED", entityType: "PendingSupport", entityId: id, description: `Soporte ${support.fileName} descartado` });
  }

  private async pending(id: string) {
    const support = await this.repo.findById(id);
    if (!support) throw new NotFoundError("PendingSupport", id);
    if (support.status !== "PENDING") throw new ConflictError("Este soporte ya fue causado o descartado.");
    return support;
  }
}
