import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./Button";

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  tone?: "primary" | "danger";
}

/**
 * Ventana de confirmacion propia de Contapro, en lugar de `window.confirm` del navegador (que se
 * ve distinto en cada navegador, no se puede estilizar y bloquea la pagina entera).
 *
 * Uso: `const [confirmDialog, confirm] = useConfirm();` ... `if (!(await confirm({ title }))) return;`
 * y renderizar `{confirmDialog}` en el componente.
 */
export function useConfirm(): [ReactNode, (options: ConfirmOptions) => Promise<boolean>] {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback((opts: ConfirmOptions) => {
    setOptions(opts);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const close = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    setOptions(null);
  }, []);

  const dialog = options ? <ConfirmDialog options={options} onClose={close} /> : null;
  return [dialog, confirm];
}

function ConfirmDialog({ options, onClose }: { options: ConfirmOptions; onClose: (value: boolean) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/40" onClick={() => onClose(false)} aria-hidden="true" />
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="relative w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
        <h2 id="confirm-title" className="text-base font-semibold text-slate-900">
          {options.title}
        </h2>
        {options.message && <div className="mt-2 text-sm text-slate-600">{options.message}</div>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onClose(false)}>
            Cancelar
          </Button>
          <Button autoFocus variant={options.tone === "danger" ? "danger" : "primary"} onClick={() => onClose(true)}>
            {options.confirmLabel ?? "Continuar"}
          </Button>
        </div>
      </div>
    </div>
  );
}
