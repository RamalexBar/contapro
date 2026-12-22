import { useState, type PropsWithChildren } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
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
  KeyRound,
  UserRound,
  Users,
  Wallet,
  Wallet2,
  X,
  type LucideIcon,
  ClipboardCheck,
  CircleDollarSign,
  ShoppingBag,
  HardHat,
  LayoutGrid,
  LogOut,
  Settings,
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
  /** Icono del modulo en la barra azul angosta de escritorio (como el menu de Siigo). */
  icon: LucideIcon;
  items: NavItem[];
}

/** Agrupado por dominio de negocio -- antes era una sola fila horizontal de 26 links sin agrupar,
 * que desbordaba en pantallas normales. */
// Orden y nombres como los de Siigo (Inicio, Ventas, Compras y gastos, Productos y servicios, Cajas y
// bancos, Nomina, Contabilidad, Reportes), para que quien viene de Siigo encuentre todo donde lo busca.
const NAV_SECTIONS: NavSection[] = [
  { label: "Principal", icon: LayoutDashboard, items: [{ to: "/dashboard", label: "Inicio", icon: LayoutDashboard }] },
  {
    label: "Ventas",
    icon: CircleDollarSign,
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
    icon: ShoppingBag,
    items: [
      { to: "/purchases", label: "Compras", icon: PackagePlus, permissions: ["suppliers.read"] },
      { to: "/expenses", label: "Gastos", icon: Receipt, permissions: ["expense.read"] },
      { to: "/suppliers", label: "Proveedores", icon: Truck, permissions: ["suppliers.read"] },
      { to: "/purchase-orders", label: "Órdenes de compra", icon: FileText, permissions: ["suppliers.read"] },
    ],
  },
  { label: "Productos y servicios", icon: Package, items: [{ to: "/products", label: "Productos e inventario", icon: Package }] },
  {
    label: "Cajas y bancos",
    icon: Landmark,
    items: [{ to: "/accounting/banks", label: "Cajas y bancos", icon: Landmark, permissions: ["accounting.read"] }],
  },
  {
    label: "Nómina",
    icon: HardHat,
    items: [
      { to: "/payroll", label: "Nómina", icon: Banknote, permissions: ["payroll.read"] },
      { to: "/employees", label: "Empleados", icon: Users, permissions: ["employee.read"] },
      { to: "/timetracking", label: "Horarios", icon: Clock, permissions: ["timetracking.clock", "timetracking.read"] },
      { to: "/time-off", label: "Vacaciones", icon: CalendarDays, permissions: ["timeoff.request", "timeoff.manage", "timeoff.read"] },
    ],
  },
  {
    label: "Contabilidad",
    icon: BookOpen,
    items: [
      { to: "/accounting", label: "Contabilidad", icon: FileSpreadsheet, permissions: ["accounting.read"] },
      { to: "/accounting/journal", label: "Libro Diario", icon: BookOpen, permissions: ["accounting.read"] },
      { to: "/accounting/exogena", label: "Exógena DIAN", icon: ScrollText, permissions: ["accounting.read"] },
    ],
  },
  { label: "Reportes", icon: BarChart3, items: [{ to: "/reports", label: "Reportes", icon: BarChart3 }] },
  {
    label: "Otros",
    icon: LayoutGrid,
    items: [
      { to: "/commissions", label: "Comisiones", icon: Percent, permissions: ["commission.read"] },
      { to: "/fixed-assets", label: "Activos fijos", icon: Building2, permissions: ["fixed-asset.read"] },
      { to: "/recurring-invoices", label: "Facturación recurrente", icon: FileText, permissions: ["recurring-invoice.read"] },
      { to: "/integrations", label: "Integraciones", icon: Plug, permissions: ["api-key.read", "webhook.read"] },
    ],
  },
  {
    label: "Configuración",
    icon: Settings,
    items: [
      { to: "/company/profile", label: "Datos de la empresa", icon: Building2, permissions: ["electronic-invoicing.read"] },
      { to: "/rbac", label: "Roles y permisos", icon: ShieldCheck, permissions: ["rbac.manage"] },
      { to: "/audit", label: "Auditoría", icon: History, permissions: ["audit.read"] },
      { to: "/billing", label: "Mi suscripción", icon: CreditCard, permissions: ["billing.manage"] },
      // Para todos: cada usuario cambia su propia contrasena.
      { to: "/account/password", label: "Cambiar contraseña", icon: KeyRound },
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

/** Modulo activo: el que tiene la ruta actual (la mas larga que coincida, ej. /accounting/banks antes que /accounting). */
function activeSectionLabel(pathname: string): string | null {
  let best: { label: string; length: number } | null = null;
  for (const section of NAV_SECTIONS) {
    for (const item of section.items) {
      if (item.external) continue;
      if ((pathname === item.to || pathname.startsWith(`${item.to}/`)) && (!best || item.to.length > best.length)) {
        best = { label: section.label, length: item.to.length };
      }
    }
  }
  return best?.label ?? null;
}

/**
 * Menu de escritorio estilo Siigo: barra azul angosta con un icono por modulo; al pasar el mouse (o
 * entrar con el teclado) se despliega por encima de la pagina con los nombres de los modulos y sus
 * pantallas. Asi la pagina gana ancho y el menu sigue a un movimiento del mouse.
 */
function DesktopRail({ userName, onLogout }: { userName?: string; onLogout: () => void }) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const { pathname } = useLocation();
  const active = activeSectionLabel(pathname);
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    visibleItems: section.items.filter((item) => !item.permissions || item.permissions.some(hasPermission)),
  })).filter((s) => s.visibleItems.length > 0);

  const itemClass = (isActive: boolean) =>
    `flex items-center gap-2.5 whitespace-nowrap rounded-md py-1.5 pl-[52px] pr-3 text-[13px] transition-colors ${
      isActive ? "bg-white font-semibold text-brand-700" : "text-white/85 hover:bg-white/15 hover:text-white"
    }`;

  return (
    <div className="no-print relative hidden w-[68px] shrink-0 md:block">
      <nav
        aria-label="Menú principal"
        className="group/nav sticky top-0 z-30 flex h-screen w-[68px] flex-col overflow-hidden bg-brand-600 shadow-lg transition-[width] duration-200 ease-out hover:w-72 focus-within:w-72"
      >
        <div className="flex-1 overflow-y-auto overflow-x-hidden py-3 [scrollbar-width:thin]">
          {sections.map((section) => {
            const isActive = active === section.label;
            const single = section.visibleItems.length === 1 ? section.visibleItems[0]! : null;
            const header = (
              <>
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors ${
                    isActive ? "bg-white text-brand-700 shadow" : "text-white group-hover/nav:bg-transparent"
                  }`}
                >
                  <section.icon size={21} strokeWidth={2} />
                </span>
                <span className="whitespace-nowrap text-sm font-semibold text-white opacity-0 transition-opacity duration-150 group-hover/nav:opacity-100 group-focus-within/nav:opacity-100">
                  {single ? single.label : section.label}
                </span>
              </>
            );
            return (
              <div key={section.label} className="px-3">
                {single && !single.external ? (
                  <NavLink to={single.to} end title={single.label} className="mb-1 flex items-center gap-3 rounded-xl hover:bg-white/15">
                    {header}
                  </NavLink>
                ) : (
                  <div title={section.label} className="mb-1 flex items-center gap-3">
                    {header}
                  </div>
                )}
                {/* Pantallas del modulo: solo con el menu desplegado. */}
                {!single && (
                  <div className="mb-2 hidden space-y-0.5 group-hover/nav:block group-focus-within/nav:block">
                    {section.visibleItems.map((item) =>
                      item.external ? (
                        <a key={item.to} href={item.to} target="_blank" rel="noopener noreferrer" className={itemClass(false)}>
                          {item.label}
                        </a>
                      ) : (
                        <NavLink key={item.to} to={item.to} end className={({ isActive: on }) => itemClass(on)}>
                          {item.label}
                        </NavLink>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="border-t border-white/20 px-3 py-3">
          <button
            type="button"
            onClick={onLogout}
            title="Salir"
            className="flex w-full items-center gap-3 rounded-xl text-left text-white hover:bg-white/15"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center">
              <LogOut size={20} />
            </span>
            <span className="min-w-0 opacity-0 transition-opacity group-hover/nav:opacity-100 group-focus-within/nav:opacity-100">
              <span className="block truncate text-sm font-semibold">Salir</span>
              <span className="block truncate text-xs text-white/75">{userName}</span>
            </span>
          </button>
        </div>
      </nav>
    </div>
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
      {/* Menu de escritorio: barra azul con iconos que se despliega al pasar el mouse (como Siigo). */}
      <DesktopRail userName={user?.fullName} onLogout={handleLogout} />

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
          <div className="hidden md:block">
            <Logo heightClassName="h-8" />
          </div>
          <div className="flex min-w-0 items-center gap-4">
            <CreateMenu />
            <BranchSwitcher />
            <Link
              to="/account/password"
              title="Cambiar contraseña"
              className="hidden items-center gap-2 text-sm font-medium text-slate-700 hover:text-brand-600 sm:flex"
            >
              <UserCircle size={20} className="text-slate-400" />
              <span className="max-w-[12rem] truncate">{user?.fullName}</span>
            </Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
      </div>
    </div>
  );
}
