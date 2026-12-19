export type ManualInvoicePaymentForm = "CASH" | "CREDIT";
/** Medio de pago de contado (codigos de SalePayment.method, ver buildPaymentDetails en factus-invoicing-client.ts). */
export type ManualInvoicePaymentMethod = "CASH" | "TRANSFER" | "CARD";

export interface ManualInvoiceItemInput {
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  /** IVA (por defecto) | INC | EXEMPT | EXCLUDED */
  taxType?: string;
  taxAmount: number;
  total: number;
}

export interface ManualInvoiceItemRecord extends ManualInvoiceItemInput {
  id: string;
}

export interface CreateManualInvoiceData {
  branchId: string;
  customerId: string | null;
  createdByUserId: string;
  issueDate: Date;
  subtotal: number;
  taxTotal: number;
  total: number;
  /** Vencimiento de la cuenta por cobrar (con cliente). */
  dueDate?: Date | null;
  paymentForm: ManualInvoicePaymentForm;
  paymentMethod?: ManualInvoicePaymentMethod | null;
  observation?: string | null;
  items: ManualInvoiceItemInput[];
}

export interface ManualInvoiceRecord {
  id: string;
  branchId: string;
  customerId: string | null;
  createdByUserId: string;
  issueDate: Date;
  subtotal: number;
  taxTotal: number;
  total: number;
  cufe: string | null;
  invoiceXmlUrl: string | null;
  createdAt: Date;
  dueDate: Date | null;
  journalEntryId: string | null;
  /** CASH = contado, CREDIT = con cuenta por cobrar (facturas anteriores sin el dato: CREDIT si tienen cliente). */
  paymentForm: ManualInvoicePaymentForm;
  paymentMethod: ManualInvoicePaymentMethod | null;
  observation: string | null;
  /** Factura historica traida de otro programa (Siigo): no se envio desde Contapro ni se contabilizo aqui. */
  imported?: { from: string; number: string; dianNumber: string | null; sellerName: string | null; dianStatus: string | null } | null;
  /** Solo en list(): numero y estado DIAN de la factura. */
  electronic?: { fullNumber: string; status: string; rejectionReason?: string | null } | null;
  /** Solo en list(): nota credito de anulacion (concepto 2), si la factura fue anulada. */
  voidNote?: { fullNumber: string | null; status: string | null } | null;
  items: ManualInvoiceItemRecord[];
}

export interface IManualInvoiceRepository {
  create(data: CreateManualInvoiceData): Promise<ManualInvoiceRecord>;
  setJournalEntryId(id: string, journalEntryId: string): Promise<void>;
  findByIdOrThrow(id: string): Promise<ManualInvoiceRecord>;
  list(): Promise<ManualInvoiceRecord[]>;
}
