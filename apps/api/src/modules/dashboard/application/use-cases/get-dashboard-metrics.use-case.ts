import type { DashboardMetrics } from "@erp/shared-types";
import { prisma } from "../../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../../shared/context/request-context";

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfMonth(): Date {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Agregador de solo-lectura para el dashboard. A proposito consulta Prisma directamente
 * (sin repositorio por modulo) porque cruza varios dominios de negocio; es un modelo de
 * lectura (reporting), no una operacion transaccional de un modulo especifico.
 */
/** Puerto minimo hacia Contabilidad: el estado de resultados (AccountingReportsService). */
export interface IncomeStatementReader {
  getIncomeStatement(from: Date, to: Date): Promise<{ netIncome: number }>;
}

/** Suma de facturas electronicas (modulo Factura electronica) validas en un rango: aceptadas por la
 * DIAN y sin nota credito de anulacion. Las ventas del POS van aparte (Sale). */
async function manualInvoiceTotals(branchId: string | undefined, from: Date): Promise<{ total: number; count: number }> {
  const rows = await prisma.manualInvoice.findMany({
    // Aceptadas por la DIAN, o historicas de Siigo que si llegaron a la DIAN.
    where: {
      branchId,
      issueDate: { gte: from },
      OR: [
        { electronicInvoice: { status: "ACCEPTED" } },
        { importedFrom: { not: null }, OR: [{ importedDianStatus: null }, { importedDianStatus: { not: "NOT_SENT" } }] },
      ],
    },
    select: { id: true, total: true },
  });
  if (rows.length === 0) return { total: 0, count: 0 };
  const voided = await prisma.creditNote.findMany({
    where: { manualInvoiceId: { in: rows.map((r) => r.id) } },
    select: { manualInvoiceId: true },
  });
  const voidedIds = new Set(voided.map((v) => v.manualInvoiceId));
  const valid = rows.filter((r) => !voidedIds.has(r.id));
  return { total: valid.reduce((sum, r) => sum + Number(r.total), 0), count: valid.length };
}

export class GetDashboardMetricsUseCase {
  constructor(private readonly incomeStatement: IncomeStatementReader) {}

  async execute(): Promise<DashboardMetrics> {
    const ctx = getTenantContext();
    const branchId = ctx.branchId ?? undefined;
    const todayStart = startOfToday();
    const monthStart = startOfMonth();

    const [
      salesToday,
      salesMonth,
      saleItemsMonth,
      activeCashSession,
      outOfStockCount,
      pendingInvoices,
      newCustomersMonth,
      invoicesToday,
      invoicesMonth,
      incomeStatementMonth,
    ] = await Promise.all([
        prisma.sale.aggregate({
          where: { branchId, status: "COMPLETED", createdAt: { gte: todayStart } },
          _sum: { total: true },
          _count: true,
        }),
        prisma.sale.aggregate({
          where: { branchId, status: "COMPLETED", createdAt: { gte: monthStart } },
          _sum: { total: true },
          _count: true,
        }),
        prisma.saleItem.findMany({
          where: { sale: { branchId, status: "COMPLETED", createdAt: { gte: monthStart } } },
          select: { productId: true, quantity: true, total: true },
        }),
        branchId
          ? prisma.cashSession.findFirst({
              where: { branchId, status: "OPEN" },
              include: { cashRegister: true },
              orderBy: { openedAt: "desc" },
            })
          : Promise.resolve(null),
        prisma.productBranchStock.count({ where: { branchId, quantity: { lte: 0 } } }),
        // Facturas por cobrar: cuentas por cobrar abiertas (ventas a credito y facturas electronicas con saldo).
        prisma.accountReceivable.count({ where: { status: { in: ["PENDING", "PARTIAL", "OVERDUE"] } } }),
        prisma.customer.count({ where: { createdAt: { gte: monthStart } } }),
        manualInvoiceTotals(branchId, todayStart),
        manualInvoiceTotals(branchId, monthStart),
        // Utilidad del mes: la del estado de resultados de toda la empresa (incluye facturas
        // electronicas, compras, gastos y nomina, que no siempre llevan sucursal), no solo el POS.
        this.incomeStatement.getIncomeStatement(monthStart, new Date()),
      ]);

    // Productos mas vendidos del mes (POS). La utilidad sale de la contabilidad (arriba).
    const productIds = [...new Set(saleItemsMonth.map((i) => i.productId))];
    const products = await prisma.product.findMany({ where: { id: { in: productIds } } });

    const topProductsMap = new Map<string, { quantitySold: number; total: number }>();
    for (const item of saleItemsMonth) {
      const qty = Number(item.quantity);
      const total = Number(item.total);
      const current = topProductsMap.get(item.productId) ?? { quantitySold: 0, total: 0 };
      current.quantitySold += qty;
      current.total += total;
      topProductsMap.set(item.productId, current);
    }

    const topProductsSorted = [...topProductsMap.entries()].sort((a, b) => b[1].quantitySold - a[1].quantitySold).slice(0, 5);
    const topProducts = topProductsSorted.map(([productId, data]) => ({
      productId,
      name: products.find((p) => p.id === productId)?.name ?? productId,
      quantitySold: data.quantitySold,
      total: data.total,
    }));

    const openedByUser = activeCashSession
      ? await prisma.user.findFirst({ where: { id: activeCashSession.openedByUserId } })
      : null;

    return {
      salesToday: { total: Number(salesToday._sum.total ?? 0) + invoicesToday.total, count: salesToday._count + invoicesToday.count },
      salesMonth: { total: Number(salesMonth._sum.total ?? 0) + invoicesMonth.total, count: salesMonth._count + invoicesMonth.count },
      estimatedProfitMonth: incomeStatementMonth.netIncome,
      activeCashSession: activeCashSession
        ? {
            id: activeCashSession.id,
            cashRegisterName: activeCashSession.cashRegister.name,
            openedByUserName: openedByUser?.fullName ?? activeCashSession.openedByUserId,
            openedAt: activeCashSession.openedAt.toISOString(),
            openingAmount: Number(activeCashSession.openingAmount),
          }
        : null,
      outOfStockCount,
      topProducts,
      pendingInvoices,
      newCustomersMonth,
    };
  }
}
