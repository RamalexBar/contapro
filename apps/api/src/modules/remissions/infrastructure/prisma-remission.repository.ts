import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type { CreateRemissionData, IRemissionRepository, RemissionRecord, RemissionStatus } from "../domain/remission.repository";

type Row = Awaited<ReturnType<typeof findRows>>[number];

function findRows(where: Record<string, unknown>) {
  return prisma.remission.findMany({ where, include: { items: true }, orderBy: { number: "desc" }, take: 500 });
}

async function toRecords(rows: Row[]): Promise<RemissionRecord[]> {
  const ids = [...new Set(rows.map((r) => r.customerId))];
  const customers = ids.length ? await prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, documentNumber: true } }) : [];
  const byId = new Map(customers.map((c) => [c.id, c]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    branchId: r.branchId,
    customerId: r.customerId,
    customerName: byId.get(r.customerId)?.name ?? "",
    customerDocument: byId.get(r.customerId)?.documentNumber ?? "",
    date: r.date,
    status: r.status as RemissionStatus,
    observation: r.observation,
    subtotal: Number(r.subtotal),
    taxTotal: Number(r.taxTotal),
    total: Number(r.total),
    costTotal: Number(r.costTotal),
    manualInvoiceId: r.manualInvoiceId,
    createdAt: r.createdAt,
    items: r.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      description: i.description,
      quantity: Number(i.quantity),
      unitPrice: Number(i.unitPrice),
      taxPercent: Number(i.taxPercent),
      total: Number(i.total),
      unitCost: Number(i.unitCost),
    })),
  }));
}

export class PrismaRemissionRepository implements IRemissionRepository {
  async create(data: CreateRemissionData): Promise<RemissionRecord> {
    const companyId = getTenantContext().companyId;
    // Consecutivo por empresa; el unique (companyId, number) protege de dos remisiones simultaneas.
    await prisma.$transaction(async (tx) => {
      const last = await tx.remission.findFirst({ where: { companyId }, orderBy: { number: "desc" }, select: { number: true } });
      await tx.remission.create({
        data: {
          id: data.id,
          companyId,
          branchId: data.branchId,
          number: (last?.number ?? 0) + 1,
          customerId: data.customerId,
          date: data.date,
          observation: data.observation,
          subtotal: data.subtotal,
          taxTotal: data.taxTotal,
          total: data.total,
          costTotal: data.costTotal,
          createdByUserId: data.createdByUserId,
          items: { create: data.items },
        },
      });
    });
    return this.findByIdOrThrow(data.id);
  }

  async list(filter: { status?: RemissionStatus; customerId?: string }): Promise<RemissionRecord[]> {
    return toRecords(await findRows({ status: filter.status, customerId: filter.customerId }));
  }

  async findByIdOrThrow(id: string): Promise<RemissionRecord> {
    const [row] = await toRecords(await findRows({ id }));
    if (!row) throw new NotFoundError("Remission", id);
    return row;
  }

  async markInvoiced(id: string, manualInvoiceId: string): Promise<boolean> {
    const { count } = await prisma.remission.updateMany({ where: { id, status: "PENDING" }, data: { status: "INVOICED", manualInvoiceId } });
    return count === 1;
  }

  async markCancelled(id: string): Promise<boolean> {
    const { count } = await prisma.remission.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    return count === 1;
  }
}
