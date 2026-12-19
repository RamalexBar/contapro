import type { ManualInvoiceItemInput, ManualInvoicePaymentForm, ManualInvoicePaymentMethod } from "./manual-invoice.repository";

export interface ImportedInvoiceData {
  branchId: string;
  customerId: string;
  createdByUserId: string;
  issueDate: Date;
  dueDate: Date | null;
  subtotal: number;
  taxTotal: number;
  total: number;
  paymentForm: ManualInvoicePaymentForm;
  paymentMethod: ManualInvoicePaymentMethod | null;
  observation: string | null;
  externalNumber: string;
  dianNumber: string | null;
  cufe: string | null;
  importedDianStatus: "ACCEPTED" | "NOT_SENT" | null;
  externalSellerName: string | null;
  /** Comprobante contable de Siigo ya importado (no se vuelve a contabilizar). */
  journalEntryId: string | null;
  items: ManualInvoiceItemInput[];
}

/** Persistencia del importador de facturas historicas de Siigo (ver ImportSiigoInvoicesUseCase). */
export interface ISiigoInvoiceImportStore {
  /** De los numeros dados, los que ya estan importados en la empresa. */
  existingExternalNumbers(references: string[]): Promise<Set<string>>;
  /** Comprobante contable importado de Siigo por numero (sourceType SiigoImport, sourceId = numero). */
  journalEntryIdsByReference(references: string[]): Promise<Map<string, string>>;
  createImported(data: ImportedInvoiceData): Promise<void>;
}
