import { prisma } from "../../../shared/prisma/prisma-client";
import type { ReceivableHistory } from "../application/receivables-as-of";

/** Cuentas por cobrar emitidas hasta una fecha, con sus abonos, para la cartera a fecha de corte. */
export class PrismaReceivableHistoryReader {
  async list(cutoffEnd: Date): Promise<ReceivableHistory[]> {
    const rows = await prisma.accountReceivable.findMany({
      where: {
        status: { not: "CANCELLED" },
        OR: [{ sale: { createdAt: { lte: cutoffEnd } } }, { manualInvoice: { issueDate: { lte: cutoffEnd } } }],
      },
      include: {
        sale: { select: { number: true, createdAt: true } },
        manualInvoice: { select: { issueDate: true, electronicInvoice: { select: { fullNumber: true } } } },
        payments: { where: { paidAt: { lte: cutoffEnd } }, select: { amount: true, paidAt: true, status: true, method: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      customerId: r.customerId,
      documentLabel: r.sale ? `#${r.sale.number}` : (r.manualInvoice?.electronicInvoice?.fullNumber ?? "manual"),
      issueDate: r.sale?.createdAt ?? r.manualInvoice?.issueDate ?? new Date(0),
      dueDate: r.dueDate,
      amount: Number(r.amount),
      status: r.status,
      payments: r.payments.map((p) => ({ amount: Number(p.amount), paidAt: p.paidAt, status: p.status, method: p.method })),
    }));
  }
}
