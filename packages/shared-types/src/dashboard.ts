export interface DashboardMetrics {
  salesToday: {
    total: number;
    count: number;
  };
  salesMonth: {
    total: number;
    count: number;
  };
  /** Utilidad del mes segun la contabilidad (ingresos - costos y gastos), de toda la empresa. */
  estimatedProfitMonth: number;
  activeCashSession: {
    id: string;
    cashRegisterName: string;
    openedByUserName: string;
    openedAt: string;
    openingAmount: number;
  } | null;
  outOfStockCount: number;
  topProducts: Array<{ productId: string; name: string; quantitySold: number; total: number }>;
  pendingInvoices: number;
  newCustomersMonth: number;
  /** Pestana «Indicadores» (como el Inicio de Siigo): ultimos 6 meses, valores antes de IVA. */
  indicators: {
    /** Mes "2026-07" .. mes actual, en hora de Colombia. */
    months: Array<{ month: string; sales: number; purchases: number; expenses: number }>;
    /** Los 5 mas vendidos del semestre por valor (facturas electronicas + POS), agrupados por nombre. */
    topProducts: Array<{ name: string; total: number }>;
  };
}
