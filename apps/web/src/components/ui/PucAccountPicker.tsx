import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { listAccounts } from "../../features/accounting/api/accounting.api";
import { isGroupingCode, searchPuc, type PucEntry } from "../../lib/puc-catalog";

interface PucAccountPickerProps {
  value: string;
  /** Codigo escrito o elegido; entry viene solo cuando se elige de la lista. */
  onChange: (code: string, entry?: PucEntry) => void;
  placeholder?: string;
  className?: string;
  required?: boolean;
}

/**
 * Campo de cuenta PUC con buscador: escribir "7" lista la clase 7, "51" los gastos de
 * administracion, "papeleria" las cuentas que lo mencionan. Las clases y grupos (1-2 digitos) se
 * muestran como titulos, no se pueden elegir. Se puede seguir escribiendo un codigo a mano.
 */
export function PucAccountPicker({ value, onChange, placeholder = "Cuenta PUC: escriba 5, 7 o una palabra", className = "", required }: PucAccountPickerProps) {
  const [open, setOpen] = useState(false);
  // Cuentas propias de la empresa (nombres editados, subcuentas creadas por ella). Sin permiso de
  // contabilidad la consulta falla y el buscador sigue funcionando solo con el catalogo.
  const { data } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts, retry: false });
  const ownAccounts = useMemo(
    () => (data?.data ?? []).filter((a) => /^[567]/.test(a.code)).map((a) => ({ code: a.code, name: a.name })),
    [data]
  );
  const results = useMemo(() => searchPuc(value, ownAccounts), [value, ownAccounts]);

  return (
    <div className={`relative ${className}`}>
      <input
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
        placeholder={placeholder}
        value={value}
        required={required}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
      />
      {open && results.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-[28rem] max-w-[90vw] overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
          {results.map((entry) =>
            isGroupingCode(entry.code) ? (
              <li key={entry.code} className="bg-slate-50 px-3 py-1 text-xs font-semibold uppercase text-slate-500">
                {entry.code} · {entry.name}
              </li>
            ) : (
              <li
                key={entry.code}
                className={`cursor-pointer px-3 py-1.5 hover:bg-brand-50 ${entry.code.length > 4 ? "pl-7" : "font-medium"}`}
                // onMouseDown (no onClick) para elegir antes de que el blur cierre la lista.
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(entry.code, entry);
                  setOpen(false);
                }}
              >
                <span className="font-mono text-slate-500">{entry.code}</span> {entry.name}
              </li>
            )
          )}
        </ul>
      )}
    </div>
  );
}
