export interface AccountPayableRecord {
  id: string;
  supplierId: string;
  purchaseId: string;
  /** Se toma de Purchase.branchId (AccountPayable no tiene su propia sucursal) -- se usa para
   * contabilizar el abono en la sucursal correcta. */
  branchId: string;
  /** Factura del proveedor que origino la cuenta ("Factura FE-123"). */
  documentLabel: string;
  /** Cuenta del pasivo si no es la 2205 por defecto (compras importadas de Siigo). */
  payableAccountId: string | null;
  amount: number;
  balance: number;
  dueDate: Date;
  status: string;
}

export interface SupplierPaymentRecord {
  id: string;
  accountPayableId: string;
  amount: number;
  method: string;
  status: "REGISTERED" | "REVERSED";
  paidAt: Date;
}

export interface RegisterPaymentResult {
  payment: SupplierPaymentRecord;
  accountPayable: AccountPayableRecord;
}

export interface ReversePaymentsResult {
  accountPayable: AccountPayableRecord;
  reversedPayments: SupplierPaymentRecord[];
}


/** Un recibo del historial (para reimprimirlo). */
export interface PaymentHistoryRow {
  id: string;
  paidAt: Date;
  amount: number;
  method: string;
  status: string;
  supplierName: string;
  supplierDocument: string;
  /** Documento que se abono (venta, factura). */
  documentLabel: string;
}

export interface PaymentHistoryFilter {
  from?: Date;
  to?: Date;
  supplierId?: string;
}

export interface IAccountPayableRepository {
  /** Historial de comprobantes de pago a proveedores, el mas reciente primero. */
  listPayments(filter: PaymentHistoryFilter): Promise<PaymentHistoryRow[]>;
  list(filter?: { status?: string }): Promise<AccountPayableRecord[]>;
  findByIdOrThrow(id: string): Promise<AccountPayableRecord>;
  /** Usado por el boton "Imprimir" del recibo de abono (GET /supplier-payments/:id/pdf) --
   * ninguna otra ruta necesitaba consultar un abono individual por id hasta ahora (registerPayment
   * ya devuelve el creado inline). */
  findPaymentByIdOrThrow(id: string): Promise<SupplierPaymentRecord>;
  /** PENDING/PARTIAL/OVERDUE -- usado por el reporte de informacion exogena DIAN (item 37,
   * formato 1009: saldos de cuentas por pagar) para sumar el saldo actual por proveedor, mismo
   * criterio que IAccountReceivableRepository.listActive(). */
  listActive(): Promise<AccountPayableRecord[]>;
  /** Valida amount <= balance DENTRO de la transaccion (mismo criterio que
   * PrismaStockMovementRepository.adjust() usa para no dejar el inventario en negativo), para
   * que dos abonos concurrentes no puedan sobregirar el saldo. */
  registerPayment(accountPayableId: string, amount: number, method: string, userId: string, paidAt?: Date): Promise<RegisterPaymentResult>;
  /** Marca REVERSED todos los abonos REGISTERED de la cuenta y restaura balance=amount,
   * status=PENDING -- usado por CancelPurchaseUseCase para poder cancelar una compra que ya
   * tiene abonos. No toca los comprobantes contables de cada abono, eso lo hace el caller
   * (necesita VoidJournalEntryUseCase, de otro modulo). No-op (retorna reversedPayments: [])
   * si no hay abonos activos. */
  reverseAllPayments(accountPayableId: string): Promise<ReversePaymentsResult>;
}
