import { apiFetch, openPdfInNewTab } from "../../../lib/api-client";

export interface SupplierRecord {
  id: string;
  name: string;
  nit: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  isObligatedToInvoice: boolean;
  documentType: string;
  municipalityCode: string | null;
  /** Declarante de renta: cambia la tarifa de retencion (servicios 4 % vs 6 %...). */
  incomeTaxDeclarant: boolean;
  /** Regimen simple, autorretenedor, gran contribuyente: sin retencion en la fuente (ReteIVA si). */
  simpleTaxRegime: boolean;
  selfWithholder: boolean;
  largeTaxpayer: boolean;
}

export interface CreateSupplierInput {
  name: string;
  nit: string;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
  isObligatedToInvoice?: boolean;
  documentType?: string;
  municipalityCode?: string;
  incomeTaxDeclarant?: boolean;
  simpleTaxRegime?: boolean;
  selfWithholder?: boolean;
  largeTaxpayer?: boolean;
}

export interface PurchaseRecord {
  id: string;
  branchId: string;
  supplierId: string;
  invoiceNumber: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  retentionTotal: number;
  status: string;
  createdAt: string;
  accountPayableId: string;
  dueDate: string;
  journalEntryId: string | null;
  currency: string;
  exchangeRate: number;
  foreignTotal: number | null;
  /** Documento soporte electronico (compras a proveedores no obligados a facturar). */
  supportDocument?: { fullNumber: string; status: string; rejectionReason: string | null } | null;
  /** CUFE de la factura electronica del proveedor (para los eventos RADIAN). */
  /** Compras historicas de Siigo: "SIIGO" y su numero alla ("FC-1-300", "DS-1-15"). */
  importedFrom?: string | null;
  externalNumber?: string | null;
  cufe?: string | null;
  radianEvents?: { eventCode: string; status: string; message: string | null; createdAt: string }[];
}

export interface PurchaseWithholdingInput {
  withholdingConceptId: string;
  base: number;
}

export interface CreatePurchaseInput {
  branchId: string;
  supplierId: string;
  invoiceNumber: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  dueDate: string;
  withholdings: PurchaseWithholdingInput[];
  currency?: string;
  exchangeRate?: number;
  /** Renglones que entran al inventario con la compra -- sin esto, la compra solo se contabiliza. */
  items?: PurchaseItemInput[];
  /** Servicio o gasto: se contabiliza a la cuenta de esta categoria de gasto, no a Inventarios. */
  expenseCategoryId?: string;
  /** Cuenta del PUC de costo o gasto (clases 5, 6 o 7) a la que va el subtotal de un servicio. */
  destinationAccountId?: string;
  /** Renglones "Gasto / Cuenta contable" (como Siigo), cada uno con su cuenta y su retencion. */
  expenseLines?: { accountId: string; description: string; quantity: number; unitPrice: number; withholdingConceptId?: string }[];
  /** Forma de pago: credito (cuenta por pagar, vacia = 2205) o contado por caja o banco. */
  payment?: { form: "CREDIT" | "CASH" | "BANK"; payableAccountId?: string; cashAccountId?: string; bankAccountId?: string };
  /** Fecha real de la compra (aaaa-mm-dd) si se registra despues; sin ella, hoy. */
  date?: string;
  /** CUFE de la factura electronica (importada del XML). */
  cufe?: string;
  /** Cuentas cambiadas en «Ver contabilizacion»: clave del renglon -> id de la cuenta. */
  accountOverrides?: Record<string, string>;
}

export interface PurchaseEntryPreviewLine {
  key: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description: string;
}

export interface PurchaseEntryPreview {
  lines: PurchaseEntryPreviewLine[];
  paymentLines: Omit<PurchaseEntryPreviewLine, "key">[];
  retentionTotal: number;
  netTotal: number;
  skippedWithholdings: string[];
}

/** «Ver contabilizacion»: el comprobante que quedaria, sin crear nada. Sin proveedor creado, sus datos tributarios. */
export function previewPurchaseEntry(
  input: Omit<CreatePurchaseInput, "supplierId"> & { supplierId?: string; supplierProfile?: { incomeTaxDeclarant: boolean; simpleTaxRegime: boolean } }
): Promise<PurchaseEntryPreview> {
  return apiFetch("/purchases/preview-entry", { method: "POST", body: input });
}

export interface PurchaseItemInput {
  productId?: string;
  newProduct?: { name: string; salePrice: number; taxRate?: number; barcode?: string };
  quantity: number;
  unitCost: number;
}

export interface AccountPayableRecord {
  id: string;
  supplierId: string;
  purchaseId: string;
  branchId: string;
  amount: number;
  balance: number;
  dueDate: string;
  status: string;
}

export function listSuppliers(search?: string): Promise<{ data: SupplierRecord[] }> {
  return apiFetch(`/suppliers${search ? `?search=${encodeURIComponent(search)}` : ""}`);
}

export function createSupplier(input: CreateSupplierInput): Promise<SupplierRecord> {
  return apiFetch("/suppliers", { method: "POST", body: input });
}

export function updateSupplier(id: string, input: Partial<CreateSupplierInput>): Promise<SupplierRecord> {
  return apiFetch(`/suppliers/${id}`, { method: "PATCH", body: input });
}

export function listPurchases(): Promise<{ data: PurchaseRecord[] }> {
  return apiFetch("/purchases");
}

export function createPurchase(
  input: CreatePurchaseInput
): Promise<PurchaseRecord & { goodsReceiptId: string | null; createdProductIds: string[]; skippedWithholdings: string[] }> {
  return apiFetch("/purchases", { method: "POST", body: input });
}

export interface ExtractedPurchaseInvoice {
  supplierName: string | null;
  supplierNit: string | null;
  invoiceNumber: string | null;
  issueDate: string | null;
  subtotal: number | null;
  taxTotal: number | null;
  total: number | null;
  currency: string;
  items: ExtractedInvoiceLine[];
  warnings: string[];
  cufe?: string | null;
  dueDate?: string | null;
  /** "XML" = leida del XML/ZIP DIAN (exacta); "AI" = foto/PDF leida con IA. */
  source?: "XML" | "AI" | "DIAN_LIST";
}

export interface ExtractedSupplierDetails {
  documentType: "NIT" | "CC" | "CE" | null;
  checkDigit: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  municipalityCode: string | null;
}

export interface ExtractedInvoiceLine {
  description: string;
  code: string | null;
  quantity: number | null;
  unitPrice: number | null;
  taxRate: number | null;
  lineTotal: number | null;
}

export interface ExtractPurchaseInvoiceResult {
  extracted: ExtractedPurchaseInvoice;
  matchedSupplier: { id: string; name: string; nit: string } | null;
  suggestedDueDate: string | null;
  lines: Array<ExtractedInvoiceLine & { matchedProduct: { id: string; name: string; sku: string } | null }>;
  supplierDetails: ExtractedSupplierDetails | null;
  alreadyRegistered: boolean;
}

export function extractPurchaseInvoice(fileBase64: string, mediaType: string): Promise<ExtractPurchaseInvoiceResult> {
  return apiFetch("/purchases/extract", { method: "POST", body: { fileBase64, mediaType } });
}

export function cancelPurchase(id: string): Promise<PurchaseRecord> {
  return apiFetch(`/purchases/${id}/cancel`, { method: "POST" });
}

export function listAccountsPayable(status?: string): Promise<{ data: AccountPayableRecord[] }> {
  return apiFetch(`/accounts-payable${status ? `?status=${encodeURIComponent(status)}` : ""}`);
}

export interface SupplierPaymentRecord {
  id: string;
  accountPayableId: string;
  amount: number;
  method: string;
  status: "REGISTERED" | "REVERSED";
  paidAt: string;
}

export function registerSupplierPayment(
  accountPayableId: string,
  input: { amount: number; method: string; bankAccountId?: string }
): Promise<{ payment: SupplierPaymentRecord; accountPayable: AccountPayableRecord }> {
  return apiFetch(`/accounts-payable/${accountPayableId}/payments`, { method: "POST", body: input });
}

/** PDF del documento soporte electronico de una compra. */
export function openSupportDocumentPdf(purchaseId: string): Promise<void> {
  return openPdfInNewTab(`/electronic-invoicing/purchases/${purchaseId}/pdf`);
}

/** Reenvia a la DIAN (via Factus) un documento soporte rechazado o que no alcanzo a salir. */
export function resubmitSupportDocument(purchaseId: string): Promise<void> {
  return apiFetch(`/electronic-invoicing/purchases/${purchaseId}/resubmit`, { method: "POST" });
}

export function printSupplierPaymentPdf(paymentId: string): Promise<void> {
  return openPdfInNewTab(`/supplier-payments/${paymentId}/pdf`);
}

/** Historial de comprobantes de pago a proveedores (para reimprimir). */
export async function listSupplierPayments(range: { from: string; to: string }) {
  const res = await apiFetch<{ data: Array<{ id: string; paidAt: string; amount: number; method: string; status: string; supplierName: string; supplierDocument: string; documentLabel: string }> }>(
    `/supplier-payments?from=${range.from}&to=${range.to}`
  );
  return res.data.map((p) => ({ ...p, partyName: p.supplierName, partyDocument: p.supplierDocument }));
}

export type RadianEventCode = "030" | "031" | "032" | "033";

export interface RadianPersonInput {
  identificationDocumentCode: number;
  identification: string;
  dv?: string;
  firstName: string;
  lastName: string;
  jobTitle: string;
  department: string;
}

/** Envia un evento RADIAN (acuse, recibo del bien, aceptacion o reclamo) a la DIAN por Factus. */
export function sendRadianEvent(
  purchaseId: string,
  input: { eventCode: RadianEventCode; claimConceptCode?: string; person: RadianPersonInput }
): Promise<{ status: "ACCEPTED" | "REJECTED"; message: string | null }> {
  return apiFetch(`/purchases/${purchaseId}/radian-events`, { method: "POST", body: input });
}

/** CUFE de una compra registrada sin el XML. */
export function setPurchaseCufe(purchaseId: string, cufe: string): Promise<void> {
  return apiFetch(`/purchases/${purchaseId}/cufe`, { method: "PUT", body: { cufe } });
}

export interface ImportSiigoPurchasesResult {
  dryRun: boolean;
  purchases: number;
  created: number;
  alreadyImported: number;
  payments: number;
  paidInFull: number;
  openPayables: number;
  openBalance: number;
  suppliersCreated: number;
  unmatchedPayments: { reference: string; supplierName: string; invoice: string; amount: number }[];
  skipped: { reference: string; reason: string }[];
  errors: { reference: string; message: string }[];
}

/** Compras (FC/DS) y pagos (RP) historicos de Siigo, desde los comprobantes ya importados a la contabilidad. */
export function importSiigoPurchases(dryRun: boolean): Promise<ImportSiigoPurchasesResult> {
  return apiFetch("/purchases/import-siigo", { method: "POST", body: { dryRun } });
}

/** Causacion desde el listado "Documentos recibidos" del portal de la DIAN (ver ReviewDianReceivedUseCase). */
export type DianReceivedStatus = "CAUSADA" | "POSIBLE" | "PENDIENTE" | "NOTA";

export interface DianReceivedRow {
  row: number;
  kind: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
  typeLabel: string;
  cufe: string;
  prefix: string;
  folio: string;
  number: string;
  issueDate: string | null;
  issuerNit: string;
  issuerName: string;
  iva: number;
  total: number;
  subtotal: number;
  status: DianReceivedStatus;
  matchedLabel: string | null;
  matchedPurchaseId: string | null;
  supplier: { id: string; name: string } | null;
}

export interface DianReceivedReview {
  rows: DianReceivedRow[];
  summary: { invoices: number; caused: number; possible: number; pending: number; pendingTotal: number; notes: number };
  warnings: string[];
}

export function reviewDianReceived(rows: unknown[][]): Promise<DianReceivedReview> {
  return apiFetch("/purchases/dian-received/review", { method: "POST", body: { rows } });
}
