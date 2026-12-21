import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Search } from "lucide-react";

export interface PartyOption {
  id: string;
  name: string;
  /** Documento que se muestra a la derecha y por el que tambien se busca (ej. "NIT 900123456"). */
  document: string;
}

interface SpecialOption {
  value: string;
  label: string;
  /** Opciones de "crear nuevo": se resaltan y tambien aparecen al final cuando se esta buscando. */
  create?: boolean;
}

interface PartyComboboxProps {
  parties: PartyOption[];
  value: string;
  onChange: (value: string) => void;
  /** Opciones fijas arriba de la lista (ej. «Consumidor final», «+ Nuevo cliente»). */
  special?: SpecialOption[];
  /** Texto cuando no hay nada elegido. */
  emptyLabel?: string;
  ariaLabel: string;
}

const MAX_RESULTS = 50;

/**
 * Buscador de clientes o proveedores por nombre o documento (como el «Buscar» de Siigo), en vez de un
 * <select> plano que obliga a recorrer toda la lista.
 */
export function PartyCombobox({ parties, value, onChange, special = [], emptyLabel = "", ariaLabel }: PartyComboboxProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const blurTimeout = useRef<ReturnType<typeof setTimeout>>();

  const selectedParty = parties.find((p) => p.id === value);
  const selectedSpecial = special.find((s) => s.value === value);
  const display = selectedParty ? `${selectedParty.name} · ${selectedParty.document}` : selectedSpecial ? selectedSpecial.label : emptyLabel;

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = parties
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.document.toLowerCase().includes(q))
      .slice(0, MAX_RESULTS)
      .map((p) => ({ value: p.id, label: p.name, detail: p.document, create: false }));
    if (!q) return [...special.map((s) => ({ ...s, detail: "", create: Boolean(s.create) })), ...matches];
    return [...matches, ...special.filter((s) => s.create).map((s) => ({ ...s, detail: "", create: true }))];
  }, [parties, special, query]);

  function choose(v: string) {
    onChange(v);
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
      if (option) choose(option.value);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        type="text"
        aria-label={ariaLabel}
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
              className={`flex cursor-pointer items-baseline justify-between gap-3 px-3 py-1.5 ${i === highlighted ? "bg-brand-50" : ""} ${
                o.create ? "font-medium text-brand-600" : i === highlighted ? "text-brand-700" : "text-slate-700"
              }`}
              onMouseDown={(e) => {
                e.preventDefault();
                if (blurTimeout.current) clearTimeout(blurTimeout.current);
                choose(o.value);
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
