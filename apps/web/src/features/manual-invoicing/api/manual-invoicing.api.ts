import type { ImportSiigoInvoicesInput, ImportSiigoInvoicesResult } from "@erp/shared-types";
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
  /** Factura historica traida de Siigo (no se envio desde Contapro). */
  imported?: { from: string; number: string; dianNumber: string | null; sellerName: string | null; dianStatus: string | null } | null;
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
  /** Factura que nace de una remision (queda facturada al guardar). */
  remissionId?: string;
  items: Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }>;
}

export function listManualInvoices(): Promise<{ data: ManualInvoiceRecord[] }> {
  return apiFetch("/manual-invoices");
}

/** Lo que devuelve crear: la factura y como le fue ante la DIAN (electronicError si no salio). */
export interface CreatedManualInvoice extends ManualInvoiceRecord {
  electronic: { fullNumber: string; status: string } | null;
  electronicError: string | null;
}

export function createManualInvoice(input: CreateManualInvoiceInput): Promise<CreatedManualInvoice> {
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

/** PDF BORRADOR de la factura tal como va, sin guardarla (marca de agua «VISTA PREVIA»). */
export function previewManualInvoicePdf(
  input: Omit<CreateManualInvoiceInput, "branchId"> & { branchId?: string; newCustomer?: { name: string; documentType: string; documentNumber: string } }
): Promise<void> {
  return openPdfInNewTab("/electronic-invoicing/manual-invoices/preview-pdf", input);
}

export function openManualInvoicePdf(manualInvoiceId: string): Promise<void> {
  return openPdfInNewTab(`/electronic-invoicing/manual-invoices/${manualInvoiceId}/pdf`);
}

/** Campos que solo trae el listado: numero/estado DIAN y la nota credito de anulacion, si la hay. */
export interface ManualInvoiceListRow extends ManualInvoiceRecord {
  electronic: { fullNumber: string; status: string; rejectionReason?: string | null } | null;
  voidNote: { fullNumber: string | null; status: string | null } | null;
}

/** Reenvia a la DIAN una factura rechazada (con los datos actuales del cliente). */
export function resubmitManualInvoice(manualInvoiceId: string, descriptionFixes: Array<{ from: string; to: string }> = []): Promise<void> {
  return apiFetch(`/electronic-invoicing/manual-invoices/${manualInvoiceId}/resubmit`, { method: "POST", body: { descriptionFixes } });
}

export function listIssuedManualInvoices(): Promise<{ data: ManualInvoiceListRow[] }> {
  return apiFetch("/manual-invoices");
}

/** Anula la factura con una nota credito por el total (concepto DIAN 2). */
export function voidManualInvoice(id: string, reason: string): Promise<{ id: string; electronic: { fullNumber: string; status: string } | null }> {
  return apiFetch(`/manual-invoices/${id}/void`, { method: "POST", body: { reason } });
}

/** Envia la factura (PDF + XML) a los correos indicados: pagaduria, contador, etc. */
export function emailManualInvoice(id: string, emails: string[]): Promise<{ sentTo: string[] }> {
  return apiFetch(`/electronic-invoicing/manual-invoices/${id}/email`, { method: "POST", body: { emails } });
}

export interface ExtractedQuote {
  customerName: string | null;
  customerDocument: string | null;
  quoteNumber: string | null;
  items: Array<{ description: string; quantity: number | null; unitPrice: number | null; taxPercent: number | null }>;
  observation: string | null;
  warnings: string[];
}

export interface ExtractQuoteResult {
  extracted: ExtractedQuote;
  matchedCustomer: { id: string; name: string; documentNumber: string } | null;
}

/** Lee con IA una cotizacion hecha fuera de Contapro (PDF o foto) para precargar la factura. */
export function extractQuote(fileBase64: string, mediaType: string): Promise<ExtractQuoteResult> {
  return apiFetch("/manual-invoices/extract-quote", { method: "POST", body: { fileBase64, mediaType } });
}

/** Trae facturas de venta historicas de Siigo (POST /manual-invoices/import-siigo). */
export function importSiigoInvoices(input: ImportSiigoInvoicesInput): Promise<ImportSiigoInvoicesResult> {
  return apiFetch("/manual-invoices/import-siigo", { method: "POST", body: input });
}
