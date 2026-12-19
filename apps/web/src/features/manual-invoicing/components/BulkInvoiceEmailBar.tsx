import { useState } from "react";
import { Mail } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { emailManualInvoice } from "../api/manual-invoicing.api";

export interface BulkEmailTarget {
  id: string;
  number: string;
  customerName: string;
  emails: string[];
}

type Result = { number: string; ok: boolean; detail: string };

/**
 * Envio masivo de facturas por correo (como en Siigo): cada factura marcada sale al correo de su
 * cliente y sus copias, una por una con el mismo envio de "Enviar por correo" (PDF y XML). Si una
 * falla, las demas siguen y al final se ve cuales salieron.
 */
export function BulkInvoiceEmailBar({ targets, onClear }: { targets: BulkEmailTarget[]; onClear: () => void }) {
  const [confirmDialog, confirm] = useConfirm();
  const [progress, setProgress] = useState<number | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);

  async function send() {
    setResults(null);
    const ok = await confirm({
      title: `¿Enviar ${targets.length} ${targets.length === 1 ? "factura" : "facturas"} por correo?`,
      message: `Cada factura sale (PDF y XML) al correo de su cliente y sus copias guardadas. Los correos enviados no se pueden recoger.`,
      confirmLabel: "Enviar correos",
    });
    if (!ok) return;
    const out: Result[] = [];
    for (const [i, t] of targets.entries()) {
      setProgress(i);
      try {
        const res = await emailManualInvoice(t.id, t.emails);
        out.push({ number: t.number, ok: true, detail: res.sentTo.join(", ") });
      } catch (err) {
        out.push({ number: t.number, ok: false, detail: (err as Error).message });
      }
    }
    setProgress(null);
    setResults(out);
    onClear();
  }

  const failed = results?.filter((r) => !r.ok) ?? [];
  return (
    <>
      {confirmDialog}
      {targets.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-brand-50 px-4 py-2 text-sm">
          <span>
            {targets.length} {targets.length === 1 ? "factura marcada" : "facturas marcadas"}
          </span>
          <Button size="sm" loading={progress !== null} onClick={() => void send()}>
            <Mail size={14} aria-hidden="true" />
            {progress !== null ? `Enviando ${progress + 1} de ${targets.length}…` : "Enviar por correo"}
          </Button>
          <Button size="sm" variant="ghost" disabled={progress !== null} onClick={onClear}>
            Quitar selección
          </Button>
        </div>
      )}
      {results && (
        <div className="border-b border-slate-200 p-4">
          <Alert tone={failed.length ? "warning" : "success"}>
            {results.length - failed.length} de {results.length} enviadas.
            {failed.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {failed.map((f) => (
                  <li key={f.number}>
                    {f.number}: {f.detail}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        </div>
      )}
    </>
  );
}
