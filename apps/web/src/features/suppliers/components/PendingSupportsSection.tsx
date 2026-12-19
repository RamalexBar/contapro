import { useRef, useState, type ChangeEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Spinner } from "../../../components/ui/Spinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import {
  discardPendingSupport,
  listPendingSupports,
  openPendingSupportFile,
  uploadPendingSupport,
  type PendingSupportStatus,
} from "../api/pending-support.api";

const ACCEPTED = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "text/xml", "application/xml"];
const STATUS_LABEL: Record<PendingSupportStatus, string> = { PENDING: "Sin causar", POSTED: "Causado", DISCARDED: "Descartado" };
const STATUS_TONE: Record<PendingSupportStatus, "warning" | "success" | "neutral"> = { PENDING: "warning", POSTED: "success", DISCARDED: "neutral" };

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Soporte por legalizar (mismo nombre y uso que en Siigo): se suben fotos/PDF de soportes de
 * compras o gastos (por ejemplo, desde el celular el que hizo la compra) y quedan "Sin causar"
 * hasta que el contador los registra como compra o gasto -- el formulario se llena leyendo el
 * soporte -- o los descarta.
 */
export function PendingSupportsSection() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmDialog, confirm] = useConfirm();
  const canManagePurchases = useAuthStore((s) => s.hasPermission("suppliers.manage"));
  const canManageExpenses = useAuthStore((s) => s.hasPermission("expense.manage"));
  const canManage = canManagePurchases || canManageExpenses;
  const [status, setStatus] = useState<PendingSupportStatus | "">("PENDING");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { data, isLoading } = useQuery({ queryKey: ["pending-supports", status], queryFn: () => listPendingSupports(status || undefined) });
  const rows = data?.data ?? [];
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["pending-supports"] });

  const uploadMutation = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        await uploadPendingSupport({ fileName: file.name, mimeType: file.type, fileBase64: await fileToBase64(file), note: note.trim() || undefined });
      }
    },
    onSuccess: () => {
      setNote("");
      invalidate();
    },
    onError: (e: Error) => setError(e.message),
    onSettled: invalidate,
  });
  const discardMutation = useMutation({ mutationFn: discardPendingSupport, onSuccess: invalidate, onError: (e: Error) => setError(e.message) });
  const viewMutation = useMutation({ mutationFn: openPendingSupportFile, onError: (e: Error) => setError(e.message) });

  function onFiles(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    const bad = files.filter((f) => !ACCEPTED.includes(f.type));
    if (bad.length > 0) return setError(`No se puede subir ${bad.map((f) => f.name).join(", ")}: el soporte debe ser una foto, un PDF o un XML.`);
    if (files.some((f) => f.size > 10 * 1024 * 1024)) return setError("Cada archivo debe pesar máximo 10 MB.");
    setError(null);
    uploadMutation.mutate(files);
  }

  async function discard(id: string, fileName: string) {
    const ok = await confirm({
      title: `¿Descartar ${fileName}?`,
      message: "Queda como descartado (no se borra) y sale de los soportes sin causar.",
      confirmLabel: "Descartar",
      tone: "danger",
    });
    if (ok) discardMutation.mutate(id);
  }

  return (
    <>
      {confirmDialog}
      <h2 className="mb-3 text-base font-semibold text-slate-900">Soporte de compras o gastos por legalizar</h2>
      {canManage && (
        <Card className="mb-4">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="Nota (opcional)" placeholder="Ej. almuerzo con cliente, pagó Julián" value={note} onChange={(e) => setNote(e.target.value)} className="w-80" />
            <input ref={fileRef} type="file" accept={ACCEPTED.join(",")} multiple className="hidden" onChange={onFiles} />
            <Button onClick={() => fileRef.current?.click()} disabled={uploadMutation.isPending}>
              <Upload size={16} aria-hidden="true" /> {uploadMutation.isPending ? "Subiendo…" : "Importar nuevo documento"}
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Foto, PDF o XML del soporte (puede subir varios a la vez). Después se causa como compra o como gasto: el formulario se llena leyendo el soporte.
          </p>
        </Card>
      )}
      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Card noPadding>
        <div className="flex items-center gap-3 px-4 py-3">
          <Select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value as PendingSupportStatus | "")} className="w-44">
            <option value="PENDING">Sin causar</option>
            <option value="POSTED">Causado</option>
            <option value="DISCARDED">Descartado</option>
            <option value="">Todos</option>
          </Select>
        </div>
        {isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState title="No hay soportes" description={status === "PENDING" ? "No hay soportes pendientes por causar." : "No hay soportes con ese estado."} />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Documento soporte</Th>
                <Th>Fecha creación</Th>
                <Th>Nota</Th>
                <Th>Comprobante</Th>
                <Th>Estado</Th>
                <Th className="text-right">Acción</Th>
              </tr>
            </TableHead>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <Td>
                    <button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => viewMutation.mutate(s.id)}>
                      {s.fileName}
                    </button>
                  </Td>
                  <Td className="whitespace-nowrap">{new Date(s.createdAt).toLocaleDateString("es-CO")}</Td>
                  <Td className="text-slate-600">{s.note ?? ""}</Td>
                  <Td>{s.documentLabel ? `${s.documentType === "PURCHASE" ? "Compra" : "Gasto"} ${s.documentLabel}` : ""}</Td>
                  <Td>
                    <Badge tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    {s.status === "PENDING" && (
                      <div className="flex justify-end gap-2">
                        {canManagePurchases && (
                          <Button size="sm" variant="secondary" onClick={() => navigate(`/purchases?supportId=${s.id}`)}>
                            Causar compra
                          </Button>
                        )}
                        {canManageExpenses && (
                          <Button size="sm" variant="secondary" onClick={() => navigate(`/expenses?supportId=${s.id}`)}>
                            Causar gasto
                          </Button>
                        )}
                        {canManage && (
                          <Button size="sm" variant="ghost" onClick={() => void discard(s.id, s.fileName)}>
                            Descartar
                          </Button>
                        )}
                      </div>
                    )}
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </>
  );
}
