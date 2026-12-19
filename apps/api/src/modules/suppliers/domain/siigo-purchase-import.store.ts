/** Linea de un comprobante de Siigo ya importado a la contabilidad. */
export interface SiigoLedgerLine {
  accountId: string;
  accountCode: string;
  debit: number;
  credit: number;
  description: string | null;
  thirdParty: { type: string; id: string; document: string; name: string } | null;
}

export interface SiigoLedgerEntry {
  journalEntryId: string;
  /** Numero de Siigo: "FC-1-300", "DS-1-15", "RP-999-280". */
  reference: string;
  branchId: string;
  date: Date;
  lines: SiigoLedgerLine[];
}

export interface ImportedPurchaseData {
  branchId: string;
  supplierId: string;
  externalNumber: string;
  invoiceNumber: string;
  date: Date;
  dueDate: Date;
  subtotal: number;
  taxTotal: number;
  retentionTotal: number;
  total: number;
  journalEntryId: string;
  payable: number;
  payableAccountId: string | null;
  payments: { externalNumber: string; journalEntryId: string; amount: number; method: string; paidAt: Date }[];
}

/** Persistencia del importador de compras y pagos historicos de Siigo (ver ImportSiigoPurchasesUseCase). */
export interface ISiigoPurchaseImportStore {
  /** Comprobantes POSTED importados de Siigo (sourceType SiigoImport) cuyos numeros empiezan por los prefijos dados. */
  loadEntries(prefixes: string[]): Promise<SiigoLedgerEntry[]>;
  existingPurchaseNumbers(): Promise<Set<string>>;
  createImported(data: ImportedPurchaseData, userId: string): Promise<void>;
}
