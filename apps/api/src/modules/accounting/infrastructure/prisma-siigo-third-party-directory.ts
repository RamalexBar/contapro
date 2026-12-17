import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import {
  documentTypeFor,
  normalizeDocument,
  type ISiigoThirdPartyDirectory,
  type SiigoThirdPartyIndex,
} from "../domain/siigo-third-party-directory";

function indexBy<T>(rows: T[], doc: (r: T) => string, id: (r: T) => string): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) {
    const key = normalizeDocument(doc(row));
    if (key && !map.has(key)) map.set(key, id(row));
  }
  return map;
}

export class PrismaSiigoThirdPartyDirectory implements ISiigoThirdPartyDirectory {
  async loadIndex(): Promise<SiigoThirdPartyIndex> {
    const companyId = getTenantContext().companyId;
    const [customers, suppliers, employees, company] = await Promise.all([
      prisma.customer.findMany({ where: { companyId }, select: { id: true, documentNumber: true } }),
      prisma.supplier.findMany({ where: { companyId }, select: { id: true, nit: true } }),
      prisma.employee.findMany({ where: { companyId }, select: { id: true, documentNumber: true } }),
      prisma.company.findFirst({ where: { id: companyId }, select: { nit: true } }),
    ]);
    return {
      customers: indexBy(customers, (c) => c.documentNumber, (c) => c.id),
      suppliers: indexBy(suppliers, (s) => s.nit, (s) => s.id),
      employees: indexBy(employees, (e) => e.documentNumber, (e) => e.id),
      companyDocument: company ? normalizeDocument(company.nit) || null : null,
    };
  }

  async createCustomer(data: { document: string; name: string }): Promise<string> {
    const companyId = getTenantContext().companyId;
    const customer = await prisma.customer.create({
      data: { companyId, documentType: documentTypeFor(data.document), documentNumber: data.document, name: data.name },
      select: { id: true },
    });
    return customer.id;
  }

  async createSupplier(data: { document: string; name: string }): Promise<string> {
    const companyId = getTenantContext().companyId;
    const supplier = await prisma.supplier.create({
      data: { companyId, documentType: documentTypeFor(data.document), nit: data.document, name: data.name },
      select: { id: true },
    });
    return supplier.id;
  }
}
