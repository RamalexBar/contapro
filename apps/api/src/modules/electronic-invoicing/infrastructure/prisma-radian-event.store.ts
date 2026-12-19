import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type { IRadianEventStore, RadianPurchase } from "../domain/radian";

export class PrismaRadianEventStore implements IRadianEventStore {
  async findPurchaseOrThrow(id: string): Promise<RadianPurchase> {
    const row = await prisma.purchase.findFirst({
      where: { id },
      select: { id: true, invoiceNumber: true, status: true, cufe: true, radianEvents: { select: { eventCode: true, status: true }, orderBy: { createdAt: "asc" } } },
    });
    if (!row) throw new NotFoundError("Purchase", id);
    return { id: row.id, invoiceNumber: row.invoiceNumber, status: row.status, cufe: row.cufe, events: row.radianEvents };
  }

  async setCufe(purchaseId: string, cufe: string): Promise<void> {
    await prisma.purchase.updateMany({ where: { id: purchaseId, companyId: getTenantContext().companyId }, data: { cufe } });
  }

  async saveEvent(data: Parameters<IRadianEventStore["saveEvent"]>[0]): Promise<void> {
    await prisma.purchaseRadianEvent.create({ data: { ...data, companyId: getTenantContext().companyId } });
  }
}
