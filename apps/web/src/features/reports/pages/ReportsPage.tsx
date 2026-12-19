import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, Search } from "lucide-react";
import { AppLayout } from "../../../components/ui/AppLayout";
import { useAuthStore } from "../../auth/hooks/useAuthStore";

interface ReportLink {
  label: string;
  hint: string;
  to: string;
  permissions: string[];
}

interface ReportGroup {
  title: string;
  reports: ReportLink[];
}

const ACC = ["accounting.read"];

/**
 * Todos los informes de Contapro en un solo lugar, agrupados como en Siigo (Ventas, Cuanto me deben,
 * Compras, Inventario, Contables, Financieros, Tributario, Nomina...) para que quien viene de Siigo
 * los encuentre donde los busca. Cada uno es un enlace directo a la pantalla/pestana que lo genera.
 */
const GROUPS: ReportGroup[] = [
  {
    title: "Ventas",
    reports: [
      { label: "Ventas por cliente", hint: "Cuánto le vendió a cada cliente, con su NIT", to: "/reports/sales?by=customer", permissions: ["sale.read"] },
      { label: "Ventas por producto", hint: "Qué productos y servicios se vendieron más", to: "/reports/sales?by=product", permissions: ["sale.read"] },
      { label: "Ventas por vendedor", hint: "Ventas de cada usuario que facturó", to: "/reports/sales?by=seller", permissions: ["sale.read"] },
      { label: "Comparativo de ventas por mes", hint: "Mes a mes, con su participación", to: "/reports/sales?by=month", permissions: ["sale.read"] },
      { label: "Facturas electrónicas emitidas", hint: "Por cliente, estado DIAN y fecha, con Excel", to: "/manual-invoices", permissions: ["sale.read", "sale.create"] },
      { label: "Cotizaciones", hint: "Por cliente y estado", to: "/quotes-notes", permissions: ["sale.read", "quote.create"] },
      { label: "Notas crédito", hint: "Anulaciones, descuentos y devoluciones", to: "/quotes-notes?tab=credit", permissions: ["sale.read", "creditnote.create"] },
      { label: "Notas débito (ventas)", hint: "Cobros adicionales sobre facturas", to: "/quotes-notes?tab=debit", permissions: ["sale.read", "debitnote.create"] },
      { label: "Devoluciones", hint: "Productos devueltos por clientes", to: "/quotes-notes?tab=returns", permissions: ["sale.read", "return.create"] },
      { label: "Facturas recurrentes", hint: "Facturación automática mensual", to: "/recurring-invoices", permissions: ["recurring-invoice.read"] },
      { label: "Comisiones por vendedor", hint: "Comisiones calculadas sobre ventas", to: "/commissions", permissions: ["commission.read"] },
      { label: "Seguimiento comercial (CRM)", hint: "Oportunidades por etapa", to: "/crm", permissions: ["opportunity.read"] },
    ],
  },
  {
    title: "Cuánto me deben y cuánto debo",
    reports: [
      { label: "Cuentas por cobrar por cliente", hint: "Saldo, vencimiento, días de mora y cartera por edades", to: "/collections", permissions: ["collection.read"] },
      { label: "Cartera a fecha de corte", hint: "Lo que debía cada cliente en una fecha, con mora a ese día y Excel", to: "/reports/receivables-as-of", permissions: ["collection.read"] },
      { label: "Recibos de caja", hint: "Historial de abonos de clientes", to: "/collections", permissions: ["collection.read"] },
      { label: "Cuentas por pagar por proveedor", hint: "Lo que se debe, vencido y por vencer", to: "/suppliers?tab=payable", permissions: ["suppliers.read"] },
      { label: "Estado de cuenta de un cliente", hint: "Todas las cuentas movidas con su NIT", to: "/customers", permissions: ["customer.read"] },
      { label: "Estado de cuenta de un proveedor", hint: "Todas las cuentas movidas con su NIT", to: "/suppliers", permissions: ["suppliers.read"] },
    ],
  },
  {
    title: "Compras y gastos",
    reports: [
      { label: "Compras por proveedor", hint: "Facturas de compra y documentos soporte", to: "/suppliers?tab=purchases", permissions: ["suppliers.read"] },
      { label: "Gastos", hint: "Por categoría, beneficiario y fecha", to: "/expenses", permissions: ["expense.read"] },
      { label: "Órdenes de compra", hint: "Pedidos a proveedores", to: "/purchase-orders", permissions: ["suppliers.read"] },
    ],
  },
  {
    title: "Productos e inventario",
    reports: [
      { label: "Listado de productos / servicios", hint: "Precios, costos y margen", to: "/products", permissions: ["product.read"] },
      { label: "Kardex", hint: "Entradas, salidas y saldo por producto", to: "/products?tab=kardex", permissions: ["product.read"] },
      { label: "Movimientos de inventario", hint: "Ajustes, traslados y entradas", to: "/products?tab=movements", permissions: ["product.read"] },
      { label: "Alertas de stock", hint: "Productos agotados o por debajo del mínimo", to: "/products?tab=alerts", permissions: ["product.read"] },
      { label: "Inventario valorizado", hint: "Valor del inventario al costo", to: "/products?tab=valuation", permissions: ACC },
      { label: "Rentabilidad por producto", hint: "Utilidad y margen de lo vendido", to: "/products?tab=profitability", permissions: ACC },
    ],
  },
  {
    title: "Contables",
    reports: [
      { label: "Libro Mayor y Balances", hint: "Libro oficial: saldo anterior, débitos, créditos y nuevo saldo", to: "/reports/official-books?book=mayor", permissions: ACC },
      { label: "Libro Diario oficial", hint: "Libro oficial: movimiento por cuenta, resumido por día", to: "/reports/official-books?book=diario", permissions: ACC },
      { label: "Libro de Inventarios y Balances", hint: "Libro oficial: activo, pasivo y patrimonio a una fecha", to: "/reports/official-books?book=inventarios", permissions: ACC },
      { label: "Libro diario", hint: "Comprobantes con sus movimientos", to: "/accounting/journal", permissions: ACC },
      { label: "Movimiento auxiliar por cuenta contable", hint: "Libro mayor de una cuenta, comprobante por comprobante", to: "/accounting?section=reports&report=ledger", permissions: ACC },
      { label: "Balance de prueba por tercero", hint: "Saldos de cada cuenta por NIT", to: "/accounting?section=reports&report=thirdparty", permissions: ACC },
      { label: "Comprobantes contables", hint: "Listado y creación de comprobantes", to: "/accounting?section=entries", permissions: ACC },
      { label: "Plan de cuentas", hint: "Listado de cuentas contables (PUC)", to: "/accounting?section=accounts", permissions: ACC },
      { label: "Conciliación de inventario (1435)", hint: "Contabilidad contra inventario", to: "/accounting?section=reports&report=inventory", permissions: ACC },
    ],
  },
  {
    title: "Financieros",
    reports: [
      { label: "Estado de situación financiera", hint: "Balance general a una fecha", to: "/accounting?section=reports&report=balance", permissions: ACC },
      { label: "Estado de resultados", hint: "Ingresos, costos, gastos y utilidad", to: "/accounting?section=reports&report=income", permissions: ACC },
      { label: "Estado de flujos de efectivo", hint: "Entradas y salidas de dinero", to: "/accounting?section=reports&report=cashflow", permissions: ACC },
      { label: "Estados financieros NIIF", hint: "Para pymes, con notas", to: "/accounting?section=reports&report=niif", permissions: ACC },
      { label: "Estado de cambios en el patrimonio", hint: "Aumentos y disminuciones del patrimonio y resultado del periodo", to: "/reports/official-books?book=patrimonio", permissions: ACC },
    ],
  },
  {
    title: "Tributario",
    reports: [
      { label: "Resumen de IVA", hint: "IVA generado y descontable del periodo", to: "/accounting?section=reports&report=vat", permissions: ACC },
      { label: "Formulario 350 (retenciones)", hint: "Retención en la fuente a declarar", to: "/accounting?section=reports&report=withholding350", permissions: ACC },
      { label: "Información exógena (medios magnéticos)", hint: "Formatos DIAN", to: "/accounting/exogena", permissions: ACC },
      { label: "Retenciones configuradas", hint: "Conceptos, tarifas y bases", to: "/accounting?section=withholding", permissions: ACC },
    ],
  },
  {
    title: "Cajas y bancos",
    reports: [
      { label: "Saldos de caja y bancos", hint: "Saldo contable de cada caja y banco", to: "/accounting/banks", permissions: ACC },
      { label: "Movimientos bancarios", hint: "Entradas y salidas por cuenta", to: "/accounting/banks", permissions: ACC },
      { label: "Cierres de caja", hint: "Turnos del punto de venta", to: "/cash", permissions: ["cash.session.open", "cash.session.close"] },
    ],
  },
  {
    title: "Nómina",
    reports: [
      { label: "Nóminas liquidadas", hint: "Por periodo, con desprendibles y archivo para el banco", to: "/payroll", permissions: ["payroll.read"] },
      { label: "Nómina electrónica", hint: "Documentos electrónicos enviados a la DIAN por mes y empleado", to: "/payroll?tab=electronic", permissions: ["payroll.read"] },
      { label: "Empleados", hint: "Listado con salario y contrato", to: "/employees", permissions: ["employee.read"] },
    ],
  },
  {
    title: "Activos fijos y auditoría",
    reports: [
      { label: "Listado de activos fijos", hint: "Costo, depreciación y valor en libros", to: "/fixed-assets", permissions: ["fixed-asset.read"] },
      { label: "Auditoría", hint: "Quién hizo qué y cuándo (incluye borrados y anulaciones)", to: "/audit", permissions: ["audit.read"] },
    ],
  },
];

export function ReportsPage() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const groups = GROUPS.map((g) => ({
    ...g,
    reports: g.reports.filter(
      (r) => r.permissions.some(hasPermission) && (!term || `${r.label} ${r.hint} ${g.title}`.toLowerCase().includes(term))
    ),
  })).filter((g) => g.reports.length > 0);

  return (
    <AppLayout>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold text-slate-900">Reportes</h1>
        <label className="relative w-full max-w-sm">
          <span className="sr-only">Buscar reporte</span>
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar reporte (ej. IVA, cartera, kardex)…"
            className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
        </label>
      </div>
      {groups.length === 0 && <p className="py-8 text-center text-sm text-slate-600">Ningún reporte coincide con la búsqueda.</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {groups.map((g) => (
          <section key={g.title} className="rounded-xl border border-slate-200 bg-white shadow-sm" aria-labelledby={`rep-${g.title}`}>
            <h2 id={`rep-${g.title}`} className="border-b border-slate-100 px-4 py-3 text-sm font-semibold text-slate-900">
              {g.title}
            </h2>
            <ul>
              {g.reports.map((r) => (
                <li key={r.label} className="border-b border-slate-100 last:border-0">
                  <Link to={r.to} className="group flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-brand-50/50">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-brand-700 group-hover:underline">{r.label}</span>
                      <span className="block text-xs text-slate-600">{r.hint}</span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-slate-400" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </AppLayout>
  );
}
