import type { ReactNode } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";

export interface ActiveFilter {
  label: string;
  onRemove: () => void;
}

/**
 * Barra de arriba de una lista: buscador, boton "Mas filtros" (abre `filters`) y los filtros activos
 * como etiquetas que se quitan con la X. Va dentro de la tarjeta de la tabla, antes de la tabla.
 */
export function ListToolbar({
  search,
  onSearch,
  placeholder = "Buscar...",
  activeFilters = [],
  filtersOpen,
  onToggleFilters,
  filters,
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder?: string;
  activeFilters?: ActiveFilter[];
  filtersOpen?: boolean;
  onToggleFilters?: () => void;
  /** Controles extra (selects) que se muestran al pulsar "Mas filtros". */
  filters?: ReactNode;
}) {
  return (
    <div className="border-b border-slate-200">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <label className="relative block min-w-[240px] flex-1">
          <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="h-10 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-500 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
        </label>
        {filters && onToggleFilters && (
          <button
            type="button"
            onClick={onToggleFilters}
            aria-expanded={filtersOpen}
            className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3.5 text-sm font-medium ${
              filtersOpen ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            Más filtros
          </button>
        )}
        {activeFilters.map((f) => (
          <button
            key={f.label}
            type="button"
            onClick={f.onRemove}
            aria-label={`Quitar filtro ${f.label}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 pl-3 pr-2 text-xs font-medium text-brand-800 hover:bg-brand-100"
          >
            {f.label}
            <X size={14} aria-hidden="true" />
          </button>
        ))}
        {activeFilters.length > 1 && (
          <button
            type="button"
            onClick={() => activeFilters.forEach((f) => f.onRemove())}
            className="px-1.5 text-xs font-medium text-brand-700 hover:underline"
          >
            Limpiar todo
          </button>
        )}
      </div>
      {filtersOpen && filters && <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 bg-slate-50 px-4 py-3">{filters}</div>}
    </div>
  );
}

/** Pie de lista: "Mostrando X de Y". */
export function ListFooter({ shown, total, noun }: { shown: number; total: number; noun: string }) {
  return (
    <div className="border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
      Mostrando {shown} de {total} {noun}
    </div>
  );
}
