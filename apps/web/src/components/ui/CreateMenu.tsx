import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Package,
  BookOpen,
  FileText,
  PackagePlus,
  Plus,
  Receipt,
  ShoppingCart,
  Truck,
  UserPlus,
  UserRound,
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

// "?new=1" abre directo el formulario en las pantallas que primero muestran la lista.
const ITEMS: CreateItem[] = [
  { label: "Factura electrónica", hint: "Factura DIAN con líneas libres", to: "/manual-invoices?new=1", icon: FileText, permissions: ["sale.create"] },
  { label: "Venta (punto de venta)", hint: "Venta rápida con productos", to: "/pos", icon: ShoppingCart, permissions: ["sale.create"] },
  { label: "Cotización", hint: "Propuesta para un cliente", to: "/quotes-notes?new=1", icon: FileText, permissions: ["quote.create"] },
  { label: "Compra", hint: "Factura o cuenta de cobro de un proveedor", to: "/purchases", icon: PackagePlus, permissions: ["suppliers.manage"] },
  { label: "Gasto", hint: "Pago de un gasto del negocio", to: "/expenses?new=1", icon: Receipt, permissions: ["expense.manage"] },
  { label: "Comprobante contable", hint: "Asiento manual", to: "/accounting", icon: BookOpen, permissions: ["accounting.manage"] },
  { label: "Cliente", hint: "Nuevo cliente", to: "/customers?new=1", icon: UserRound, permissions: ["customer.manage"] },
  { label: "Producto", hint: "Nuevo producto del inventario", to: "/products?new=1", icon: Package, permissions: ["product.create"] },
  { label: "Proveedor", hint: "Nuevo proveedor", to: "/suppliers?new=1", icon: Truck, permissions: ["suppliers.manage"] },
  { label: "Empleado", hint: "Nuevo empleado", to: "/employees", icon: UserPlus, permissions: ["employee.create"] },
];

/** Boton "+ Crear" fijo en la barra superior (patron de Siigo): crear cualquier documento desde cualquier pantalla. */
export function CreateMenu() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const items = ITEMS.filter((i) => i.permissions.some(hasPermission));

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

  if (items.length === 0) return null;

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
        <div role="menu" className="absolute right-0 z-40 mt-2 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                navigate(item.to);
              }}
              className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-slate-50"
            >
              <item.icon size={18} className="mt-0.5 shrink-0 text-brand-600" aria-hidden="true" />
              <span>
                <span className="block text-sm font-medium text-slate-900">{item.label}</span>
                <span className="block text-xs text-slate-600">{item.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
