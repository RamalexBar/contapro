import type { CustomerRecord, ICustomerRepository } from "../../domain/customer.repository";

/**
 * Correos que reciben copia de la factura (pagaduria, contador...), ademas del principal. Se
 * guardan en minuscula, sin repetidos y sin repetir el correo principal del cliente.
 */
export class UpdateCustomerEmailsUseCase {
  constructor(private readonly repo: ICustomerRepository) {}

  async execute(id: string, additionalEmails: string[]): Promise<CustomerRecord> {
    const customer = await this.repo.findByIdOrThrow(id);
    const primary = customer.email?.trim().toLowerCase() ?? null;
    const cleaned = [...new Set(additionalEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))].filter((e) => e !== primary);
    return this.repo.updateAdditionalEmails(id, cleaned);
  }
}
