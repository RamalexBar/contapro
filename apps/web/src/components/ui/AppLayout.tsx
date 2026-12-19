import { useState, type PropsWithChildren } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  Banknote,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  Landmark,
  Menu,
  Package,
  PackagePlus,
  Percent,
  Plug,
  Receipt,
  ScrollText,
  ShieldCheck,
  ShoppingCart,
  Target,
  Truck,
  UserCircle,
  UserRound,
  Users,
  Wallet,
  Wallet2,
  X,
  type LucideIcon,
  ClipboardCheck,
} from "lucide-react";
import { useAuthStore } from "../../features/auth/hooks/useAuthStore";
import { BranchSwitcher } from "./BranchSwitcher";
import { CreateMenu } from "./CreateMenu";
import { getSubscriptionAccess } from "../../features/billing/api/billing.api";
import { Button } from "./Button";
import { Logo } from "./Logo";

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permissions?: string[];
  /** Archivo estatico (ej. el manual en PDF): se abre en una pestana nueva, no es una ruta de la app. */
  external?: boolean;
}

interface NavSection {
  label: string;
  items: NavItem[];
}

/** Agrupado por dominio de negocio -- antes era una sola fila horizontal de 26 links sin agrupar,
 * que desbordaba en pantallas normales. */
// Orden y nombres como los de Siigo (Inicio, Ventas, Compras y gastos, Productos y servicios, Cajas y
// bancos, Nomina, Contabilidad, Reportes), para que quien viene de Siigo encuentre todo donde lo busca.
const NAV_SECTIONS: NavSection[] = [
  { label: "Principal", items: [{ to: "/dashboard", label: "Inicio", icon: LayoutDashboard }] },
  {
    label: "Ventas",
    items: [
      { to: "/manual-invoices", label: "Factura electrónica", icon: FileText, permissions: ["sale.create"] },
      { to: "/pos", label: "Punto de venta", icon: ShoppingCart },
      { to: "/cash", label: "Caja", icon: Wallet },
      {
        to: "/quotes-notes",
        label: "Cotizaciones y notas",
        icon: FileText,
        permissions: ["quote.create", "creditnote.create", "debitnote.create", "return.create", "sale.read"],
      },
      { to: "/remissions", label: "Remisiones", icon: ClipboardCheck, permissions: ["sale.read"] },
      { to: "/collections", label: "Cuentas por cobrar", icon: Wallet2, permissions: ["collection.read"] },
      { to: "/customers", label: "Clientes", icon: UserRound, permissions: ["customer.read"] },
      { to: "/crm", label: "Seguimiento comercial", icon: Target, permissions: ["opportunity.read"] },
    ],
  },
  {
    label: "Compras y gastos",
    items: [
      { to: "/purchases", label: "Compras", icon: PackagePlus, permissions: ["suppliers.read"] },
      { to: "/expenses", label: "Gastos", icon: Receipt, permissions: ["expense.read"] },
      { to: "/suppliers", label: "Proveedores", icon: Truck, permissions: ["suppliers.read"] },
      { to: "/purchase-orders", label: "Órdenes de compra", icon: FileText, permissions: ["suppliers.read"] },
    ],
  },
  { label: "Productos y servicios", items: [{ to: "/products", label: "Productos e inventario", icon: Package }] },
  {
    label: "Cajas y bancos",
    items: [{ to: "/accounting/banks", label: "Cajas y bancos", icon: Landmark, permissions: ["accounting.read"] }],
  },
  {
    label: "Nómina",
    items: [
      { to: "/payroll", label: "Nómina", icon: Banknote, permissions: ["payroll.read"] },
      { to: "/employees", label: "Empleados", icon: Users, permissions: ["employee.read"] },
      { to: "/timetracking", label: "Horarios", icon: Clock, permissions: ["timetracking.clock", "timetracking.read"] },
      { to: "/time-off", label: "Vacaciones", icon: CalendarDays, permissions: ["timeoff.request", "timeoff.manage", "timeoff.read"] },
    ],
  },
  {
    label: "Contabilidad",
    items: [
      { to: "/accounting", label: "Contabilidad", icon: FileSpreadsheet, permissions: ["accounting.read"] },
      { to: "/accounting/journal", label: "Libro Diario", icon: BookOpen, permissions: ["accounting.read"] },
      { to: "/accounting/exogena", label: "Exógena DIAN", icon: ScrollText, permissions: ["accounting.read"] },
    ],
  },
  { label: "Reportes", items: [{ to: "/reports", label: "Reportes", icon: BarChart3 }] },
  {
    label: "Otros",
    items: [
      { to: "/commissions", label: "Comisiones", icon: Percent, permissions: ["commission.read"] },
      { to: "/fixed-assets", label: "Activos fijos", icon: Building2, permissions: ["fixed-asset.read"] },
      { to: "/recurring-invoices", label: "Facturación recurrente", icon: FileText, permissions: ["recurring-invoice.read"] },
      { to: "/integrations", label: "Integraciones", icon: Plug, permissions: ["api-key.read", "webhook.read"] },
    ],
  },
  {
    label: "Configuración",
    items: [
      { to: "/company/profile", label: "Datos de la empresa", icon: Building2, permissions: ["electronic-invoicing.read"] },
      { to: "/rbac", label: "Roles y permisos", icon: ShieldCheck, permissions: ["rbac.manage"] },
      { to: "/audit", label: "Auditoría", icon: History, permissions: ["audit.read"] },
      { to: "/billing", label: "Mi suscripción", icon: CreditCard, permissions: ["billing.manage"] },
      // Manual de uso para todos los usuarios (apps/api/scripts/user-manual genera el PDF).
      { to: "/manual-contapro.pdf", label: "Ver manual", icon: BookMarked, external: true },
    ],
  },
];


const shortDate = (iso: string) => new Intl.DateTimeFormat("es-CO", { day: "numeric", month: "long" }).format(new Date(iso));

/** Aviso dentro de la app sobre la suscripcion -- antes el unico recordatorio era por correo
 * (8/5/3/1/0 dias, ver saas-admin/README.md), asi que si el cliente no revisaba el correo nunca se
 * enteraba usando el sistema mismo.
 *  - Por vencer (3 dias o menos): solo quien paga (`billing.manage`), para no alarmar a cajeros.
 *  - Vencida (gracia de 2 dias) y en solo lectura (suspendida): todos, porque a todos les afecta --
 *    en solo lectura el servidor rechaza cualquier registro (enforceSubscriptionWriteAccess).
 * El combo de Cajapro se renueva en Cajapro: no se manda a "Mi suscripcion". */
function SubscriptionBanner() {
  const canManageBilling = useAuthStore((s) => s.hasPermission("billing.manage"));
  const { data } = useQuery({
    queryKey: ["subscription-access"],
    queryFn: getSubscriptionAccess,
    staleTime: 60 * 1000,
  });

  if (!data) return null;

  const action = data.billedByCajapro ? (
    <span>Renueve el plan «Anual con Contapro» en Cajapro.</span>
  ) : canManageBilling ? (
    <NavLink to="/billing" className="underline hover:no-underline">
      Pagar ahora
    </NavLink>
  ) : (
    <span>Pídale a quien administra la cuenta que pague el plan.</span>
  );

  let tone = "bg-warning-600";
  let label: string;
  if (data.readOnly) {
    tone = "bg-danger-600";
    label = "Su suscripción está suspendida: puede consultar su información, pero no registrar ni cambiar nada.";
  } else if (data.status === "GRACE_PERIOD") {
    label = data.graceEndsAt
      ? `Su plan venció. Tiene hasta el ${shortDate(data.graceEndsAt)} para pagar; después Contapro queda solo para consultar.`
      : "Su plan venció. Pague pronto: después Contapro queda solo para consultar.";
  } else {
    if (!canManageBilling) return null;
    const daysRemaining = Math.ceil((new Date(data.currentPeriodEnd).getTime() - Date.now()) / 86_400_000);
    if (daysRemaining > 3 || daysRemaining < 0) return null;
    if (daysRemaining <= 1) tone = "bg-danger-600";
    label = daysRemaining === 0 ? "Su suscripción vence hoy." : `Su suscripción vence en ${daysRemaining} día${daysRemaining === 1 ? "" : "s"}.`;
  }

  return (
    <div className={`no-print flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-sm font-medium text-white ${tone}`}>
      <span>{label}</span>
      {action}
    </div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const hasPermission = useAuthStore((s) => s.hasPermission);

  return (
    <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {NAV_SECTIONS.map((section) => {
        const visibleItems = section.items.filter((item) => !item.permissions || item.permissions.some(hasPermission));
        if (visibleItems.length === 0) return null;
        return (
          <div key={section.label}>
            <p className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{section.label}</p>
            <div className="space-y-0.5">
              {visibleItems.map((item) =>
                item.external ? (
                  <a
                    key={item.to}
                    href={item.to}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={onNavigate}
                    className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    <item.icon size={17} strokeWidth={2} />
                    {item.label}
                  </a>
                ) : (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${
                      isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`
                  }
                >
                  <item.icon size={17} strokeWidth={2} />
                  {item.label}
                </NavLink>
                )
              )}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export function AppLayout({ children }: PropsWithChildren) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  function handleLogout() {
    clearSession();
    navigate("/login");
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <div className="no-print">
        <SubscriptionBanner />
      </div>
      <div className="flex min-h-0 flex-1">
      {/* Sidebar de escritorio -- siempre visible en md+. */}
      <aside className="no-print hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="border-b border-slate-200 px-4 py-4">
          <Logo />
        </div>
        <SidebarContent />
        <div className="border-t border-slate-200 p-3">
          <p className="truncate px-1 text-sm font-medium text-slate-700">{user?.fullName}</p>
          <Button variant="secondary" size="sm" className="mt-2 w-full" onClick={handleLogout}>
            Salir
          </Button>
        </div>
      </aside>

      {/* Sidebar movil -- overlay deslizante, oculto por defecto. */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative flex w-72 max-w-[80vw] flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 py-4 pl-4 pr-3">
              <Logo />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
                aria-label="Cerrar menú"
              >
                <X size={20} />
              </button>
            </div>
            <SidebarContent onNavigate={() => setMobileNavOpen(false)} />
            <div className="border-t border-slate-200 p-3">
              <p className="truncate px-1 text-sm font-medium text-slate-700">{user?.fullName}</p>
              <Button variant="secondary" size="sm" className="mt-2 w-full" onClick={handleLogout}>
                Salir
              </Button>
            </div>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Antes el nombre del usuario logueado solo aparecia al fondo del sidebar de escritorio
            (facil de perder de vista) y ni siquiera en movil salvo que se abriera el menu -- esta
            barra queda visible siempre, arriba a la derecha, en ambos tamanos de pantalla. */}
        <header className="no-print flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          {/* shrink-0: en el celular el logo se encogia y el selector de sucursal le quedaba encima */}
          <div className="flex shrink-0 items-center gap-3 md:hidden">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
              aria-label="Abrir menú"
            >
              <Menu size={20} />
            </button>
            <Logo heightClassName="h-7 sm:h-9" />
          </div>
          <div className="hidden md:block" />
          <div className="flex min-w-0 items-center gap-4">
            <CreateMenu />
            <BranchSwitcher />
            <div className="hidden items-center gap-2 text-sm font-medium text-slate-700 sm:flex">
              <UserCircle size={20} className="text-slate-400" />
              <span className="max-w-[12rem] truncate">{user?.fullName}</span>
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
      </div>
    </div>
  );
}
