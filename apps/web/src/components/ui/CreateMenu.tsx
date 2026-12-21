import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Banknote,
  BookOpen,
  ClipboardList,
  FileMinus,
  FilePlus,
  FileSignature,
  FileText,
  HandCoins,
  Landmark,
  Package,
  PackagePlus,
  Plus,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  Truck,
  UserPlus,
  UserRound,
  Wallet2,
  type LucideIcon,
} from "lucide-react";
import { useAuthStore } from "../../features/auth/hooks/useAuthStore";

interface CreateItem {
  label: string;
  hint: string;
  to: string;
  icon: LucideIcon;
  permissions: string[];
}

interface CreateGroup {
  title: string;
  items: CreateItem[];
}

// Mismas columnas y nombres que el "Crear" de Siigo (Clientes / Proveedores / Personal / Otros).
// "?new=1" abre directo el formulario en las pantallas que primero muestran la lista.
const GROUPS: CreateGroup[] = [
  {
    title: "Clientes",
    items: [
      { label: "Factura de venta", hint: "Factura electrónica DIAN", to: "/manual-invoices?new=1", icon: FileText, permissions: ["sale.create"] },
      { label: "Venta en el punto de venta", hint: "Venta rápida con productos", to: "/pos", icon: ShoppingCart, permissions: ["sale.create"] },
      { label: "Recibo de caja", hint: "Pago o abono de un cliente a una o varias facturas", to: "/collections?new=1", icon: Wallet2, permissions: ["collection.read"] },
      { label: "Cotización", hint: "Propuesta para un cliente", to: "/quotes-notes?new=1", icon: FileText, permissions: ["quote.create"] },
      { label: "Nota crédito", hint: "Descuento o anulación de una factura", to: "/quotes-notes?tab=credit", icon: FileMinus, permissions: ["creditnote.create"] },
      { label: "Nota débito (ventas)", hint: "Cobro adicional sobre una factura", to: "/quotes-notes?tab=debit", icon: FilePlus, permissions: ["debitnote.create"] },
      { label: "Cliente", hint: "Nuevo cliente", to: "/customers?new=1", icon: UserRound, permissions: ["customer.manage"] },
    ],
  },
  {
    title: "Proveedores",
    items: [
      { label: "Factura de compra / gasto", hint: "Factura de un proveedor (o importe su XML/ZIP)", to: "/purchases", icon: PackagePlus, permissions: ["suppliers.manage"] },
      { label: "Documento soporte", hint: "Compra a quien no factura: se genera solo al registrar la compra", to: "/purchases", icon: FileSignature, permissions: ["suppliers.manage"] },
      { label: "Gasto", hint: "Arriendo, servicios, papelería…", to: "/expenses?new=1", icon: Receipt, permissions: ["expense.manage"] },
      { label: "Recibo de pago / egreso", hint: "Pago a un proveedor", to: "/suppliers?tab=payable", icon: HandCoins, permissions: ["suppliers.manage"] },
      { label: "Orden de compra", hint: "Pedido a un proveedor", to: "/purchase-orders", icon: ClipboardList, permissions: ["suppliers.manage"] },
      { label: "Proveedor", hint: "Nuevo proveedor", to: "/suppliers?new=1", icon: Truck, permissions: ["suppliers.manage"] },
    ],
  },
  {
    title: "Personal",
    items: [
      { label: "Empleado", hint: "Nuevo empleado", to: "/employees", icon: UserPlus, permissions: ["employee.create"] },
      { label: "Nómina", hint: "Liquidar la nómina del periodo", to: "/payroll?new=1", icon: Banknote, permissions: ["payroll.read"] },
      { label: "Usuario", hint: "Usuarios, roles y permisos", to: "/rbac", icon: ShieldCheck, permissions: ["rbac.manage"] },
    ],
  },
  {
    title: "Otros",
    items: [
      { label: "Comprobante contable", hint: "Asiento manual", to: "/accounting?section=entries", icon: BookOpen, permissions: ["accounting.manage"] },
      { label: "Producto / servicio", hint: "Nuevo producto del inventario", to: "/products?new=1", icon: Package, permissions: ["product.create"] },
      { label: "Cuenta bancaria", hint: "Nueva caja o banco", to: "/accounting/banks", icon: Landmark, permissions: ["accounting.manage"] },
    ],
  },
];

/** Boton "+ Crear" fijo en la barra superior (patron de Siigo): crear cualquier documento desde cualquier pantalla. */
export function CreateMenu() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => i.permissions.some(hasPermission)) })).filter((g) => g.items.length > 0);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (groups.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700"
      >
        <Plus size={16} aria-hidden="true" />
        Crear
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-2 grid max-h-[80vh] w-[min(46rem,calc(100vw-2rem))] grid-cols-1 gap-x-6 gap-y-4 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:grid-cols-2 lg:grid-cols-4"
        >
          {groups.map((g) => (
            <div key={g.title} role="group" aria-label={g.title}>
              <div className="mb-1.5 px-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.title}</div>
              {g.items.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  title={item.hint}
                  onClick={() => {
                    setOpen(false);
                    navigate(item.to);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-slate-800 hover:bg-brand-50 hover:text-brand-700"
                >
                  <item.icon size={15} className="shrink-0 text-brand-600" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
