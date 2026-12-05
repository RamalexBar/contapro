import type { CreateCustomerData, CustomerRecord, ICustomerRepository } from "../../domain/customer.repository";
import { normalizeNitForStorage } from "../../../../shared/normalize-nit";

export class CreateCustomerUseCase {
  constructor(private readonly repo: ICustomerRepository) {}
  async execute(data: CreateCustomerData): Promise<CustomerRecord> {
    // NIT sin DV ni puntos: el DV se calcula al facturar (ver normalize-nit.ts).
    return this.repo.create({ ...data, documentNumber: normalizeNitForStorage(data.documentType, data.documentNumber) });
  }
}
