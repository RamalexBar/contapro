import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type { CreateCustomerData, CustomerRecord, ICustomerRepository } from "../domain/customer.repository";

function toRecord(row: {
  id: string;
  documentType: string;
  documentNumber: string;
  name: string;
  email: string | null;
  additionalEmails: string[];
  phone: string | null;
  address: string | null;
  creditLimit: unknown;
  currentBalance: unknown;
  isActive: boolean;
  priceListId: string | null;
  municipalityCode: string | null;
  dianIdentityDocumentId: string | null;
  dianTypeOrganizationId: string | null;
  dianTaxRegimeId: string | null;
  dianTaxLevelId: string | null;
  dianCountryId: string | null;
  dianCityId: string | null;
  dianPostalCode: string | null;
}): CustomerRecord {
  return {
    id: row.id,
    documentType: row.documentType,
    documentNumber: row.documentNumber,
    name: row.name,
    email: row.email,
    additionalEmails: row.additionalEmails,
    phone: row.phone,
    address: row.address,
    creditLimit: Number(row.creditLimit),
    currentBalance: Number(row.currentBalance),
    isActive: row.isActive,
    priceListId: row.priceListId,
    municipalityCode: row.municipalityCode,
    dianIdentityDocumentId: row.dianIdentityDocumentId,
    dianTypeOrganizationId: row.dianTypeOrganizationId,
    dianTaxRegimeId: row.dianTaxRegimeId,
    dianTaxLevelId: row.dianTaxLevelId,
    dianCountryId: row.dianCountryId,
    dianCityId: row.dianCityId,
    dianPostalCode: row.dianPostalCode,
  };
}

export class PrismaCustomerRepository implements ICustomerRepository {
  async create(data: CreateCustomerData): Promise<CustomerRecord> {
    const row = await prisma.customer.create({
      data: {
        companyId: getTenantContext().companyId,
        documentType: data.documentType,
        documentNumber: data.documentNumber,
        name: data.name,
        email: data.email,
        additionalEmails: data.additionalEmails ?? [],
        phone: data.phone,
        address: data.address,
        creditLimit: data.creditLimit ?? 0,
        priceListId: data.priceListId,
        municipalityCode: data.municipalityCode,
        dianIdentityDocumentId: data.dianIdentityDocumentId,
        dianTypeOrganizationId: data.dianTypeOrganizationId,
        dianTaxRegimeId: data.dianTaxRegimeId,
        dianTaxLevelId: data.dianTaxLevelId,
        dianCountryId: data.dianCountryId,
        dianCityId: data.dianCityId,
        dianPostalCode: data.dianPostalCode,
      },
    });
    return toRecord(row);
  }

  async list(search?: string): Promise<CustomerRecord[]> {
    const rows = await prisma.customer.findMany({
      where: { isActive: true, ...(search ? { name: { contains: search, mode: "insensitive" } } : {}) },
      orderBy: { name: "asc" },
      // Los selectores de compras/ventas cargan la lista completa: con 100 se perdian los ultimos por
      // orden alfabetico (paso con los 135 proveedores importados de Siigo).
      take: 5000,
    });
    return rows.map(toRecord);
  }

  async findByIdOrThrow(id: string): Promise<CustomerRecord> {
    const row = await prisma.customer.findFirst({ where: { id, companyId: getTenantContext().companyId } });
    if (!row) throw new NotFoundError("Customer", id);
    return toRecord(row);
  }

  async findByDocumentNumber(documentNumber: string): Promise<CustomerRecord | null> {
    const row = await prisma.customer.findFirst({ where: { documentNumber } });
    return row ? toRecord(row) : null;
  }

  async updatePriceList(id: string, priceListId: string | null): Promise<CustomerRecord> {
    // findByIdOrThrow confirma pertenencia al tenant primero -- update() por id no queda cubierto
    // por tenant.extension.ts, mismo criterio ya aplicado en otros repos de este repo.
    await this.findByIdOrThrow(id);
    const row = await prisma.customer.update({ where: { id }, data: { priceListId } });
    return toRecord(row);
  }

  async updateAdditionalEmails(id: string, additionalEmails: string[]): Promise<CustomerRecord> {
    await this.findByIdOrThrow(id);
    const row = await prisma.customer.update({ where: { id }, data: { additionalEmails } });
    return toRecord(row);
  }
}
