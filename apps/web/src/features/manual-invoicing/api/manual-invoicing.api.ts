import { apiFetch, openPdfInNewTab } from "../../../lib/api-client";

export interface ManualInvoiceItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  taxAmount: number;
  total: number;
}

export interface ManualInvoiceRecord {
  id: string;
  branchId: string;
  customerId: string | null;
  createdByUserId: string;
  issueDate: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  cufe: string | null;
  invoiceXmlUrl: string | null;
  createdAt: string;
  paymentForm: "CASH" | "CREDIT";
  paymentMethod: "CASH" | "TRANSFER" | "CARD" | null;
  observation: string | null;
  items: ManualInvoiceItem[];
}

export interface CreateManualInvoiceInput {
  branchId: string;
  customerId?: string;
  /** Vencimiento de la cuenta por cobrar (YYYY-MM-DD). */
  dueDate?: string;
  /** CASH = contado, CREDIT = a credito (exige cliente). */
  paymentForm: "CASH" | "CREDIT";
  paymentMethod?: "CASH" | "TRANSFER" | "CARD";
  observation?: string;
  items: Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }>;
}

export function listManualInvoices(): Promise<{ data: ManualInvoiceRecord[] }> {
  return apiFetch("/manual-invoices");
}

export function createManualInvoice(input: CreateManualInvoiceInput): Promise<ManualInvoiceRecord> {
  return apiFetch("/manual-invoices", { method: "POST", body: input });
}

export interface ManualInvoiceElectronicStatus {
  id: string;
  fullNumber: string;
  cufe: string;
  status: string;
  rejectionReason?: string | null;
}

export function getManualInvoiceElectronicStatus(manualInvoiceId: string): Promise<ManualInvoiceElectronicStatus> {
  return apiFetch(`/electronic-invoicing/manual-invoices/${manualInvoiceId}`);
}

export function openManualInvoicePdf(manualInvoiceId: string): Promise<void> {
  return openPdfInNewTab(`/electronic-invoicing/manual-invoices/${manualInvoiceId}/pdf`);
}

/** Campos que solo trae el listado: numero/estado DIAN y la nota credito de anulacion, si la hay. */
export interface ManualInvoiceListRow extends ManualInvoiceRecord {
  electronic: { fullNumber: string; status: string } | null;
  voidNote: { fullNumber: string | null; status: string | null } | null;
}

export function listIssuedManualInvoices(): Promise<{ data: ManualInvoiceListRow[] }> {
  return apiFetch("/manual-invoices");
}

/** Anula la factura con una nota credito por el total (concepto DIAN 2). */
export function voidManualInvoice(id: string, reason: string): Promise<{ id: string; electronic: { fullNumber: string; status: string } | null }> {
  return apiFetch(`/manual-invoices/${id}/void`, { method: "POST", body: { reason } });
}
