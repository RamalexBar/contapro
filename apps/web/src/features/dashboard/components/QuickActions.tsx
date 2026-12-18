import { Link } from "react-router-dom";
import { Banknote, BookOpen, FileText, PackagePlus, Receipt, ShoppingCart, Wallet2, FileSignature, type LucideIcon } from "lucide-react";
import { useAuthStore } from "../../auth/hooks/useAuthStore";

interface QuickAction {
  label: string;
  hint: string;
  to: string;
  icon: LucideIcon;
  permissions: string[];
}

const ACTIONS: QuickAction[] = [
  { label: "Crea una factura", hint: "Factura electrónica DIAN", to: "/manual-invoices?new=1", icon: FileText, permissions: ["sale.create"] },
  { label: "Vende en el POS", hint: "Venta rápida con productos", to: "/pos", icon: ShoppingCart, permissions: ["sale.create"] },
  {
    label: "Crea un documento soporte",
    hint: "Compra a quien no factura: se genera solo",
    to: "/purchases",
    icon: FileSignature,
    permissions: ["suppliers.manage"],
  },
  { label: "Registra una compra", hint: "Factura de un proveedor", to: "/purchases", icon: PackagePlus, permissions: ["suppliers.manage"] },
  { label: "Registra un gasto", hint: "Arriendo, servicios, papelería…", to: "/expenses?new=1", icon: Receipt, permissions: ["expense.manage"] },
  { label: "Liquida la nómina", hint: "Nómina del mes y desprendibles", to: "/payroll", icon: Banknote, permissions: ["payroll.read"] },
  { label: "Revisa la cartera", hint: "Cuentas por cobrar y cobranza", to: "/collections", icon: Wallet2, permissions: ["collection.read"] },
  { label: "Consulta el Libro Diario", hint: "Comprobantes y cuentas", to: "/accounting/journal", icon: BookOpen, permissions: ["accounting.read"] },
];

/** Accesos directos de la pantalla de inicio (patron de Siigo): las tareas del dia a un clic. */
export function QuickActions() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const actions = ACTIONS.filter((a) => a.permissions.some(hasPermission));
  if (actions.length === 0) return null;
  return (
    <section aria-labelledby="quick-actions-title" className="mb-6">
      <h2 id="quick-actions-title" className="mb-3 text-sm font-semibold text-slate-700">
        ¿Qué quieres hacer hoy?
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {actions.map((a) => (
          <Link
            key={a.label}
            to={a.to}
            className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-brand-300 hover:bg-brand-50/40"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600 group-hover:bg-brand-100">
              <a.icon size={20} aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-900">{a.label}</span>
              <span className="block text-xs text-slate-600">{a.hint}</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
