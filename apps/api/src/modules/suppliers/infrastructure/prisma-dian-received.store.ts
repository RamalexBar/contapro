import { basePrisma } from "@erp/database";
import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import type { IDianReceivedStore, KnownSupplier, RegisteredExpenseRef, RegisteredPurchaseRef } from "../domain/dian-received.store";

export class PrismaDianReceivedStore implements IDianReceivedStore {
  async companyNit(): Promise<string | null> {
    const company = await basePrisma.company.findFirst({ where: { id: getTenantContext().companyId }, select: { nit: true } });
    return company?.nit ?? null;
  }

  async purchases(from: Date, to: Date): Promise<RegisteredPurchaseRef[]> {
    const rows = await prisma.purchase.findMany({
      where: { status: { not: "CANCELLED" }, createdAt: { gte: from, lte: to } },
      select: { id: true, invoiceNumber: true, externalNumber: true, cufe: true, total: true, createdAt: true, supplierId: true },
    });
    const suppliers = await prisma.supplier.findMany({ where: { id: { in: [...new Set(rows.map((p) => p.supplierId))] } }, select: { id: true, nit: true, name: true } });
    const byId = new Map(suppliers.map((s) => [s.id, s]));
    return rows.map((p) => ({
      id: p.id,
      supplierNit: byId.get(p.supplierId)?.nit ?? "",
      supplierName: byId.get(p.supplierId)?.name ?? "",
      invoiceNumber: p.invoiceNumber,
      label: p.externalNumber ? `${p.externalNumber} (${p.invoiceNumber})` : p.invoiceNumber,
      cufe: p.cufe,
      total: Number(p.total),
      date: p.createdAt,
    }));
  }

  async expenses(from: Date, to: Date): Promise<RegisteredExpenseRef[]> {
    const rows = await prisma.expense.findMany({
      where: { status: { not: "CANCELLED" }, date: { gte: from, lte: to } },
      select: { id: true, payeeDocumentNumber: true, payeeName: true, total: true, date: true },
    });
    return rows.map((e) => ({ ...e, total: Number(e.total) }));
  }

  async suppliers(): Promise<KnownSupplier[]> {
    return prisma.supplier.findMany({ select: { id: true, name: true, nit: true } });
  }
}
