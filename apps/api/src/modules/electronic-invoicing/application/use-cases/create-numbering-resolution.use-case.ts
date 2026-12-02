import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type {
  CreateNumberingResolutionData,
  IInvoiceNumberingResolutionRepository,
  NumberingResolutionRecord,
} from "../../domain/invoice-numbering-resolution.repository";

export class CreateNumberingResolutionUseCase {
  constructor(
    private readonly repo: IInvoiceNumberingResolutionRepository,
    private readonly audit: AuditService
  ) {}

  async execute(data: CreateNumberingResolutionData): Promise<NumberingResolutionRecord> {
    if (data.rangeTo < data.rangeFrom) {
      throw new ValidationError("El rango hasta debe ser mayor o igual que el rango desde");
    }
    if (data.nextNumber !== undefined && (data.nextNumber < data.rangeFrom || data.nextNumber > data.rangeTo)) {
      throw new ValidationError(`El siguiente numero (${data.nextNumber}) debe estar dentro del rango ${data.rangeFrom}-${data.rangeTo}`);
    }
    const resolution = await this.repo.create(data);

    await this.audit.record({
      action: "INVOICE_NUMBERING_RESOLUTION_CREATED",
      entityType: "InvoiceNumberingResolution",
      entityId: resolution.id,
      description: `Resolucion de numeracion DIAN registrada: ${resolution.resolutionNumber} (${resolution.prefix} ${resolution.rangeFrom}-${resolution.rangeTo})${data.nextNumber ? `, siguiente numero ${data.nextNumber}` : ""}`,
    });

    return resolution;
  }
}
