import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { formatCOP } from "@erp/shared-utils";
import { AlertCircle, Banknote, DollarSign, PackageX, ReceiptText, TrendingUp, UserPlus, Wallet } from "lucide-react";
import { getDashboardMetrics } from "../api/dashboard.api";
import { StatCard } from "../components/StatCard";
import { QuickActions } from "../components/QuickActions";
import { IndicatorsPanel } from "../components/IndicatorsPanel";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Spinner } from "../../../components/ui/Spinner";
import { Alert } from "../../../components/ui/Alert";
import { TimeOffNotices } from "../../time-off/components/TimeOffNotices";

export function DashboardPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard-metrics"], queryFn: getDashboardMetrics });
  // Pestanas como el Inicio de Siigo: «Accesos directos» y «Indicadores» (graficas del semestre).
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "indicators" ? "indicators" : "shortcuts";
  const tabs = [
    { id: "shortcuts", label: "Accesos directos" },
    { id: "indicators", label: "Indicadores" },
  ] as const;

  return (
    <AppLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Inicio</h1>
      <div className="mb-5 flex gap-1 border-b border-slate-200">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setParams(t.id === "shortcuts" ? {} : { tab: t.id }, { replace: true })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
              tab === t.id ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <TimeOffNotices showPending />
      {tab === "indicators" && data && <IndicatorsPanel indicators={data.indicators} />}
      {tab === "shortcuts" && <QuickActions />}
      {isLoading && <Spinner />}
      {error && (
        <Alert tone="danger">
          <span className="flex items-center gap-1.5">
            <AlertCircle size={14} /> No se pudo cargar el dashboard
          </span>
        </Alert>
      )}
      {tab === "shortcuts" && data && (
        <h2 className="mb-3 text-sm font-semibold text-slate-700">Cómo va el negocio</h2>
      )}
      {tab === "shortcuts" && data && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Ventas de hoy"
            value={formatCOP(data.salesToday.total)}
            hint={`${data.salesToday.count} ventas y facturas`}
            icon={DollarSign}
          />
          <StatCard
            label="Ventas del mes"
            value={formatCOP(data.salesMonth.total)}
            hint={`${data.salesMonth.count} ventas y facturas`}
            icon={TrendingUp}
          />
          <StatCard label="Utilidad del mes" value={formatCOP(data.estimatedProfitMonth)} hint="Ingresos menos costos y gastos, según la contabilidad" icon={Banknote} />
          <StatCard
            label="Caja activa"
            value={data.activeCashSession ? formatCOP(data.activeCashSession.openingAmount) : "Sin abrir"}
            hint={data.activeCashSession?.cashRegisterName}
            icon={Wallet}
          />
          <StatCard label="Productos agotados" value={data.outOfStockCount} icon={PackageX} />
          <StatCard label="Facturas por cobrar" value={data.pendingInvoices} hint="Ventas a crédito y facturas con saldo" icon={ReceiptText} />
          <StatCard label="Clientes nuevos (mes)" value={data.newCustomersMonth} icon={UserPlus} />
          <StatCard label="Producto más vendido" value={data.topProducts[0]?.name ?? "-"} />
        </div>
      )}
    </AppLayout>
  );
}
