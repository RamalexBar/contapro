import { parseNitInput } from "@erp/shared-utils";
import type { DocumentFileInput } from "../../../../shared/ai/document-file";
import type { CustomerRecord, ICustomerRepository } from "../../../customers/domain/customer.repository";
import type { ExtractedQuote, IQuoteExtractionService } from "../../domain/quote-extraction.port";

export interface ExtractQuoteResult {
  extracted: ExtractedQuote;
  /** Cliente de Contapro con el mismo documento, si existe. Nunca crea uno nuevo. */
  matchedCustomer: Pick<CustomerRecord, "id" | "name" | "documentNumber"> | null;
}

/**
 * "Subir cotizacion" en Factura electronica: lee una cotizacion hecha fuera de Contapro y
 * devuelve sus renglones para precargar la factura (el usuario revisa y emite). Busca el cliente
 * por documento exacto, probando con y sin DV (los clientes viejos pueden tener el NIT guardado
 * con guion).
 */
export class ExtractQuoteUseCase {
  constructor(
    private readonly extractionService: IQuoteExtractionService,
    private readonly customerRepo: ICustomerRepository
  ) {}

  async execute(file: DocumentFileInput): Promise<ExtractQuoteResult> {
    const extracted = await this.extractionService.extract(file);
    return { extracted, matchedCustomer: await this.matchCustomer(extracted.customerDocument) };
  }

  private async matchCustomer(document: string | null): Promise<ExtractQuoteResult["matchedCustomer"]> {
    const nit = document ? parseNitInput(document) : null;
    if (!nit) return null;
    for (const candidate of [nit.base, `${nit.base}-${nit.checkDigit}`]) {
      const customer = await this.customerRepo.findByDocumentNumber(candidate);
      if (customer) return { id: customer.id, name: customer.name, documentNumber: customer.documentNumber };
    }
    return null;
  }
}
