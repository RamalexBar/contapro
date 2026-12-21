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

const BOGOTA = "America/Bogota";
/** "2026-07" del instante dado, en hora de Colombia (el servidor corre en UTC). */
export function monthKey(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: BOGOTA, year: "numeric", month: "2-digit" }).formatToParts(date);
  return `${parts.find((p) => p.type === "year")!.value}-${parts.find((p) => p.type === "month")!.value}`;
}

/** Los ultimos `count` meses terminando en el actual, y el instante en que empieza el primero (00:00 Colombia = 05:00 UTC). */
export function lastMonths(now: Date, count: number): { keys: string[]; from: Date } {
  const [y, m] = monthKey(now).split("-").map(Number) as [number, number];
  const keys: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const [fy, fm] = keys[0]!.split("-").map(Number) as [number, number];
  return { keys, from: new Date(Date.UTC(fy, fm - 1, 1, 5)) };
}

/**
 * Indicadores del Inicio (como la pestana de Siigo): ventas, compras y gastos por mes de los ultimos
 * 6 meses, antes de IVA, y los 5 productos mas vendidos del periodo. Las facturas electronicas cuentan
 * con el mismo criterio de «Ventas del mes» (aceptadas por la DIAN o historicas de Siigo enviadas, sin
 * nota credito de anulacion).
 */
async function semesterIndicators(branchId: string | undefined): Promise<DashboardMetrics["indicators"]> {
  const { keys, from } = lastMonths(new Date(), 6);
  const [sales, invoices, purchases, expenses] = await Promise.all([
    prisma.sale.findMany({
      where: { branchId, status: "COMPLETED", createdAt: { gte: from } },
      select: { createdAt: true, subtotal: true, items: { select: { productId: true, total: true } } },
    }),
    prisma.manualInvoice.findMany({
      where: {
        branchId,
        issueDate: { gte: from },
        OR: [
          { electronicInvoice: { status: "ACCEPTED" } },
          { importedFrom: { not: null }, OR: [{ importedDianStatus: null }, { importedDianStatus: { not: "NOT_SENT" } }] },
        ],
      },
      select: { id: true, issueDate: true, subtotal: true, items: { select: { description: true, total: true, taxAmount: true } } },
    }),
    prisma.purchase.findMany({ where: { branchId, status: { not: "CANCELLED" }, createdAt: { gte: from } }, select: { createdAt: true, subtotal: true } }),
    prisma.expense.findMany({ where: { branchId, status: { not: "CANCELLED" }, date: { gte: from } }, select: { date: true, subtotal: true } }),
  ]);
  const voided = invoices.length
    ? new Set(
        (await prisma.creditNote.findMany({ where: { manualInvoiceId: { in: invoices.map((i) => i.id) } }, select: { manualInvoiceId: true } })).map(
          (v) => v.manualInvoiceId
        )
      )
    : new Set<string | null>();

  const byMonth = new Map(keys.map((k) => [k, { month: k, sales: 0, purchases: 0, expenses: 0 }]));
  const add = (date: Date, field: "sales" | "purchases" | "expenses", value: number) => {
    const row = byMonth.get(monthKey(date));
    if (row) row[field] += value;
  };
  const top = new Map<string, number>();
  const addTop = (name: string, value: number) => top.set(name, (top.get(name) ?? 0) + value);

  for (const s of sales) {
    add(s.createdAt, "sales", Number(s.subtotal));
  }
  const productNames = new Map(
    (await prisma.product.findMany({ where: { id: { in: [...new Set(sales.flatMap((s) => s.items.map((i) => i.productId)))] } }, select: { id: true, name: true } })).map(
      (p) => [p.id, p.name]
    )
  );
  for (const s of sales) for (const i of s.items) addTop(productNames.get(i.productId) ?? "Producto", Number(i.total));
  for (const inv of invoices) {
    if (voided.has(inv.id)) continue;
    add(inv.issueDate, "sales", Number(inv.subtotal));
    for (const i of inv.items) addTop(i.description.trim(), Number(i.total) - Number(i.taxAmount));
  }
  for (const p of purchases) add(p.createdAt, "purchases", Number(p.subtotal));
  for (const e of expenses) add(e.date, "expenses", Number(e.subtotal));

  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    months: [...byMonth.values()].map((r) => ({ month: r.month, sales: round(r.sales), purchases: round(r.purchases), expenses: round(r.expenses) })),
    topProducts: [...top.entries()]
      .filter(([, total]) => total > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, total]) => ({ name, total: round(total) })),
  };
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
      indicators,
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
        semesterIndicators(branchId),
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
      indicators,
    };
  }
}
