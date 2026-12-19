import type { WithholdingType } from "../../accounting/domain/withholding-concept.repository";

export interface ComputedPurchaseWithholding {
  withholdingConceptId: string;
  type: WithholdingType;
  base: number;
  ratePercent: number;
  amount: number;
  // Subcuenta 2365xx de la retefuente (ver retefuente-accounts.ts); null en ReteIVA/ReteICA y en compras viejas.
  accountCode?: string | null;
}

export interface CreatePurchaseData {
  branchId: string;
  supplierId: string;
  invoiceNumber: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  dueDate: Date;
  retentionTotal: number;
  withholdings: ComputedPurchaseWithholding[];
  // Multi-moneda informativa (item 33 de docs/ALCANCE.md) -- ver suppliers.prisma.
  currency: string;
  exchangeRate: number;
  // Fecha real de la factura del proveedor, para contabilizar en el periodo correcto -- si se
  // omite (unico caso hoy: el formulario interno) se usa el momento del registro, igual que
  // siempre. Usado por la API publica (POST /purchases), donde el POS puede sincronizar una
  // recepcion dias despues de la fecha real de la factura.
  date?: Date;
  // Cuenta de destino alternativa a Inventario (1435) cuando la compra es un servicio, no
  // mercancia -- ver PostPurchaseJournalEntryUseCase. Si se omite, se contabiliza como siempre
  // (Inventario).
  destinationAccount?: { code: string; name: string };
  /** CUFE de la factura electronica del proveedor (del XML), para los eventos RADIAN. */
  cufe?: string | null;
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
  withholdings: ComputedPurchaseWithholding[];
  status: string;
  createdAt: Date;
  accountPayableId: string;
  dueDate: Date;
  journalEntryId: string | null;
  // Multi-moneda informativa (item 33) -- foreignTotal es derivado (null si currency === "COP").
  currency: string;
  exchangeRate: number;
  foreignTotal: number | null;
  /** Solo en el listado: documento soporte electronico (compras a no obligados a facturar). */
  supportDocument?: { fullNumber: string; status: string; rejectionReason: string | null } | null;
  cufe?: string | null;
  /** Compras historicas de Siigo: "SIIGO" y su numero alla ("FC-1-300"). */
  importedFrom?: string | null;
  externalNumber?: string | null;
  /** Solo en el listado: eventos RADIAN enviados (codigo y estado), del mas antiguo al mas reciente. */
  radianEvents?: { eventCode: string; status: string; message: string | null; createdAt: Date }[];
}

export interface IPurchaseRepository {
  create(data: CreatePurchaseData): Promise<PurchaseRecord>;
  findByIdOrThrow(id: string): Promise<PurchaseRecord>;
  list(filters: { take?: number; skip?: number }): Promise<PurchaseRecord[]>;
  /** Todas las compras REGISTERED (excluye CANCELLED) creadas dentro del año calendario dado --
   * usado por el reporte de informacion exogena DIAN (item 37 de docs/ALCANCE.md). Sin paginar:
   * el reporte necesita el total exacto del año, no una pagina. */
  listForYear(year: number): Promise<PurchaseRecord[]>;
  /** Se llama despues de create(), una vez se conoce el id del comprobante contable que
   * PostPurchaseJournalEntryUseCase genero -- se guarda para poder anularlo si la compra se
   * cancela (CancelPurchaseUseCase). */
  setJournalEntryId(id: string, journalEntryId: string): Promise<void>;
  /** Marca Purchase y su AccountPayable como CANCELLED en una sola transaccion. El llamador
   * (CancelPurchaseUseCase) ya valido que la cuenta por pagar no tiene abonos todavia. */
  cancel(id: string): Promise<PurchaseRecord>;
}
