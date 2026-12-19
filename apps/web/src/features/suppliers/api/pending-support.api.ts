import { apiFetch, BASE_URL, openPdfInNewTab } from "../../../lib/api-client";
import { useAuthStore } from "../../auth/hooks/useAuthStore";

export type PendingSupportStatus = "PENDING" | "POSTED" | "DISCARDED";

export interface PendingSupportRecord {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  note: string | null;
  status: PendingSupportStatus;
  documentType: "PURCHASE" | "EXPENSE" | null;
  documentId: string | null;
  documentLabel: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export function listPendingSupports(status?: PendingSupportStatus): Promise<{ data: PendingSupportRecord[] }> {
  return apiFetch(`/pending-supports${status ? `?status=${status}` : ""}`);
}

export function uploadPendingSupport(input: { fileName: string; mimeType: string; fileBase64: string; note?: string }): Promise<PendingSupportRecord> {
  return apiFetch("/pending-supports", { method: "POST", body: input });
}

export function postPendingSupport(id: string, input: { documentType: "PURCHASE" | "EXPENSE"; documentId: string; documentLabel: string }): Promise<void> {
  return apiFetch(`/pending-supports/${id}/post`, { method: "POST", body: input });
}

export function discardPendingSupport(id: string): Promise<void> {
  return apiFetch(`/pending-supports/${id}/discard`, { method: "POST" });
}

/** Abre el archivo del soporte en una pestana nueva. */
export function openPendingSupportFile(id: string): Promise<void> {
  return openPdfInNewTab(`/pending-supports/${id}/file`);
}

/** Descarga el soporte como File, para pasarlo por el lector de facturas/soportes con IA. */
export async function fetchPendingSupportFile(support: Pick<PendingSupportRecord, "id" | "fileName" | "mimeType">): Promise<File> {
  const { accessToken } = useAuthStore.getState();
  const res = await fetch(`${BASE_URL}/pending-supports/${support.id}/file`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} });
  if (!res.ok) throw new Error("No se pudo descargar el soporte");
  return new File([await res.blob()], support.fileName, { type: support.mimeType });
}

export function getPendingSupport(id: string): Promise<PendingSupportRecord | undefined> {
  return listPendingSupports().then((r) => r.data.find((s) => s.id === id));
}
