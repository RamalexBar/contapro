/**
 * Lo que ya esta causado en Contapro, para cruzarlo con el listado de "Documentos recibidos" que el
 * representante legal exporta del portal de la DIAN (ver ReviewDianReceivedUseCase).
 */
export interface RegisteredPurchaseRef {
  id: string;
  supplierNit: string;
  supplierName: string;
  invoiceNumber: string;
  /** Numero con que se muestra en la lista (externalNumber de Siigo o el de la factura). */
  label: string;
  cufe: string | null;
  total: number;
  date: Date;
}

export interface RegisteredExpenseRef {
  id: string;
  payeeDocumentNumber: string | null;
  payeeName: string;
  total: number;
  date: Date;
}

export interface KnownSupplier {
  id: string;
  name: string;
  nit: string;
}

export interface IDianReceivedStore {
  companyNit(): Promise<string | null>;
  /** Compras no anuladas registradas entre esas fechas. */
  purchases(from: Date, to: Date): Promise<RegisteredPurchaseRef[]>;
  /** Gastos no anulados entre esas fechas. */
  expenses(from: Date, to: Date): Promise<RegisteredExpenseRef[]>;
  suppliers(): Promise<KnownSupplier[]>;
}
