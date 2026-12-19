import { apiFetch } from "../../../lib/api-client";

export type RemissionStatus = "PENDING" | "INVOICED" | "CANCELLED";

export interface RemissionRecord {
  id: string;
  number: number;
  branchId: string;
  customerId: string;
  customerName: string;
  customerDocument: string;
  date: string;
  status: RemissionStatus;
  observation: string | null;
  subtotal: number;
  taxTotal: number;
  total: number;
  costTotal: number;
  manualInvoiceId: string | null;
  createdAt: string;
  items: { id: string; productId: string | null; description: string; quantity: number; unitPrice: number; taxPercent: number; total: number }[];
}

export interface CreateRemissionInput {
  branchId: string;
  customerId: string;
  date: string;
  observation?: string;
  items: { productId?: string | null; description: string; quantity: number; unitPrice: number; taxPercent: number }[];
}

export const remissionLabel = (n: number) => `RM-${n}`;

export function listRemissions(): Promise<RemissionRecord[]> {
  return apiFetch("/remissions");
}

export function getRemission(id: string): Promise<RemissionRecord> {
  return apiFetch(`/remissions/${id}`);
}

export function createRemission(body: CreateRemissionInput): Promise<RemissionRecord> {
  return apiFetch("/remissions", { method: "POST", body });
}

export function cancelRemission(id: string): Promise<RemissionRecord> {
  return apiFetch(`/remissions/${id}/cancel`, { method: "POST", body: {} });
}
