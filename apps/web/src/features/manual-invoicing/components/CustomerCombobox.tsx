import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Search } from "lucide-react";
import type { CustomerRecord } from "../../customers/api/customer.api";

interface CustomerComboboxProps {
  customers: CustomerRecord[];
  /** "" = consumidor final; `newValue` = crear cliente nuevo; si no, el id del cliente. */
  value: string;
  onChange: (value: string) => void;
  newValue: string;
  allowNew: boolean;
}

const MAX_RESULTS = 50;

type Option = { value: string; label: string; detail?: string };

/**
 * Buscador de clientes por nombre o documento (como el «Cliente: Buscar» de Siigo), en vez del
 * <select> plano que obligaba a recorrer toda la lista de clientes.
 */
export function CustomerCombobox({ customers, value, onChange, newValue, allowNew }: CustomerComboboxProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const blurTimeout = useRef<ReturnType<typeof setTimeout>>();

  const selected = customers.find((c) => c.id === value);
  const display = value === newValue ? "+ Nuevo cliente" : selected ? `${selected.name} · ${selected.documentNumber}` : "Consumidor final";

  const options = useMemo<Option[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = customers
      .filter((c) => c.isActive !== false)
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.documentNumber.includes(q))
      .slice(0, MAX_RESULTS)
      .map((c) => ({ value: c.id, label: c.name, detail: `${c.documentType} ${c.documentNumber}` }));
    const fixed: Option[] = [{ value: "", label: "Consumidor final" }];
    if (allowNew) fixed.push({ value: newValue, label: "+ Nuevo cliente" });
    return [...(q ? [] : fixed), ...matches, ...(q && allowNew ? [{ value: newValue, label: "+ Nuevo cliente" }] : [])];
  }, [customers, query, allowNew, newValue]);

  function choose(option: Option) {
    onChange(option.value);
    setQuery("");
    setOpen(false);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open) {
      if (e.key === "ArrowDown") setOpen(true);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = options[highlighted];
      if (option) choose(option);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        type="text"
        aria-label="Cliente"
        className="w-full rounded-md border border-slate-300 py-2 pl-3 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        placeholder="Buscar por nombre o documento"
        value={open ? query : display}
        onFocus={() => {
          setOpen(true);
          setQuery("");
          setHighlighted(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlighted(0);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          blurTimeout.current = setTimeout(() => setOpen(false), 150);
        }}
      />
      <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
      {open && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {options.length === 0 && <li className="px-3 py-2 text-slate-400">Sin resultados</li>}
          {options.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 ${i === highlighted ? "bg-brand-50 text-brand-700" : "text-slate-700"} ${o.value === newValue ? "font-medium text-brand-600" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                if (blurTimeout.current) clearTimeout(blurTimeout.current);
                choose(o);
              }}
              onMouseEnter={() => setHighlighted(i)}
            >
              <span>{o.label}</span>
              {o.detail && <span className="shrink-0 font-mono text-xs text-slate-400">{o.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
