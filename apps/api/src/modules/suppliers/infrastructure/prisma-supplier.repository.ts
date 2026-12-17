import { Prisma } from "@erp/database";
import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { ConflictError, NotFoundError } from "../../../shared/errors/app-error";
import type { CreateSupplierData, ISupplierRepository, SupplierRecord, UpdateSupplierData } from "../domain/supplier.repository";

function toRecord(row: {
  id: string;
  name: string;
  nit: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  isObligatedToInvoice: boolean;
  documentType: string;
  municipalityCode: string | null;
  incomeTaxDeclarant: boolean;
  simpleTaxRegime: boolean;
  selfWithholder: boolean;
  largeTaxpayer: boolean;
}): SupplierRecord {
  return {
    id: row.id,
    name: row.name,
    nit: row.nit,
    contactName: row.contactName,
    phone: row.phone,
    email: row.email,
    address: row.address,
    isActive: row.isActive,
    isObligatedToInvoice: row.isObligatedToInvoice,
    documentType: row.documentType,
    municipalityCode: row.municipalityCode,
    incomeTaxDeclarant: row.incomeTaxDeclarant,
    simpleTaxRegime: row.simpleTaxRegime,
    selfWithholder: row.selfWithholder,
    largeTaxpayer: row.largeTaxpayer,
  };
}

export class PrismaSupplierRepository implements ISupplierRepository {
  async create(data: CreateSupplierData): Promise<SupplierRecord> {
    try {
      const row = await prisma.supplier.create({
        data: {
          companyId: getTenantContext().companyId,
          name: data.name,
          nit: data.nit,
          contactName: data.contactName,
          phone: data.phone,
          email: data.email,
          address: data.address,
          isObligatedToInvoice: data.isObligatedToInvoice ?? true,
          documentType: data.documentType,
          municipalityCode: data.municipalityCode,
          incomeTaxDeclarant: data.incomeTaxDeclarant ?? true,
          simpleTaxRegime: data.simpleTaxRegime ?? false,
          selfWithholder: data.selfWithholder ?? false,
          largeTaxpayer: data.largeTaxpayer ?? false,
        },
      });
      return toRecord(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError(`Ya existe un proveedor con el NIT ${data.nit}`);
      }
      throw err;
    }
  }

  async list(search?: string): Promise<SupplierRecord[]> {
    const rows = await prisma.supplier.findMany({
      where: { isActive: true, ...(search ? { name: { contains: search, mode: "insensitive" } } : {}) },
      orderBy: { name: "asc" },
      // Los selectores de compras/ventas cargan la lista completa: con 100 se perdian los ultimos por
      // orden alfabetico (paso con los 135 proveedores importados de Siigo).
      take: 5000,
    });
    return rows.map(toRecord);
  }

  async update(id: string, data: UpdateSupplierData): Promise<SupplierRecord> {
    await this.findByIdOrThrow(id); // confirma que es de la empresa (update por id no queda scoped)
    try {
      const row = await prisma.supplier.update({
        where: { id },
        data: {
          name: data.name,
          nit: data.nit,
          contactName: data.contactName,
          phone: data.phone,
          email: data.email,
          address: data.address,
          isObligatedToInvoice: data.isObligatedToInvoice,
          documentType: data.documentType,
          municipalityCode: data.municipalityCode,
          incomeTaxDeclarant: data.incomeTaxDeclarant,
          simpleTaxRegime: data.simpleTaxRegime,
          selfWithholder: data.selfWithholder,
          largeTaxpayer: data.largeTaxpayer,
        },
      });
      return toRecord(row);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        throw new ConflictError(`Ya existe un proveedor con el NIT ${data.nit}`);
      }
      throw err;
    }
  }

  async findByIdOrThrow(id: string): Promise<SupplierRecord> {
    const row = await prisma.supplier.findFirst({ where: { id } });
    if (!row) throw new NotFoundError("Supplier", id);
    return toRecord(row);
  }

  async findByNit(nit: string): Promise<SupplierRecord | null> {
    const row = await prisma.supplier.findFirst({ where: { nit } });
    return row ? toRecord(row) : null;
  }
}
