/**
 * Pestanas de modulo (subrayadas, arriba de la pagina) -- el patron de Siigo que el usuario pidio
 * copiar: cada modulo muestra sus secciones como pestanas y uno siempre sabe donde esta.
 */
export function ModuleTabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="mb-6 flex flex-wrap gap-1 border-b border-slate-200">
      {tabs.map((t) => {
        const active = t.value === value;
        return (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.value)}
            className={`-mb-px border-b-2 px-3.5 py-2.5 text-sm transition-colors ${
              active ? "border-brand-600 font-semibold text-brand-700" : "border-transparent font-medium text-slate-600 hover:text-slate-900"
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
