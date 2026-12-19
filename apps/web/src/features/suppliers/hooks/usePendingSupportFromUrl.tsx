import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Alert } from "../../../components/ui/Alert";
import {
  fetchPendingSupportFile,
  getPendingSupport,
  openPendingSupportFile,
  postPendingSupport,
  type PendingSupportRecord,
} from "../api/pending-support.api";

/**
 * "Causar" desde Soporte por legalizar: llega ?supportId=, se descarga el archivo y se entrega a
 * `onFile` (que lo pasa por el lector con IA y abre el formulario). Al registrar el documento,
 * `markPosted` deja el soporte como Causado y enlazado.
 */
export function usePendingSupportFromUrl(onFile: (file: File) => void) {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [support, setSupport] = useState<PendingSupportRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef<string | null>(null);
  const onFileRef = useRef(onFile);
  onFileRef.current = onFile;

  useEffect(() => {
    const id = params.get("supportId");
    if (!id || handled.current === id) return;
    handled.current = id;
    const next = new URLSearchParams(params);
    next.delete("supportId");
    setParams(next, { replace: true });
    getPendingSupport(id)
      .then(async (s) => {
        if (!s || s.status !== "PENDING") throw new Error("Ese soporte ya no está pendiente por causar.");
        setSupport(s);
        onFileRef.current(await fetchPendingSupportFile(s));
      })
      .catch((e: Error) => setError(e.message));
  }, [params, setParams]);

  async function markPosted(documentType: "PURCHASE" | "EXPENSE", documentId: string, documentLabel: string) {
    if (!support) return;
    try {
      await postPendingSupport(support.id, { documentType, documentId, documentLabel });
      setSupport(null);
    } catch (e) {
      setError(`El documento se registró, pero no se pudo marcar el soporte como causado: ${(e as Error).message}`);
    }
    queryClient.invalidateQueries({ queryKey: ["pending-supports"] });
  }

  const banner =
    error ? (
      <div className="mb-4">
        <Alert tone="danger">{error}</Alert>
      </div>
    ) : support ? (
      <div className="mb-4">
        <Alert tone="info">
          Causando el soporte por legalizar <strong>{support.fileName}</strong>
          {support.note ? ` (${support.note})` : ""}. Al registrar, queda como causado.{" "}
          <button type="button" className="font-medium underline" onClick={() => void openPendingSupportFile(support.id)}>
            Ver soporte
          </button>
        </Alert>
      </div>
    ) : null;

  return { support, markPosted, banner };
}
