export type RemissionStatus = "PENDING" | "INVOICED" | "CANCELLED";

export interface RemissionItemRecord {
  id: string;
  productId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  total: number;
  unitCost: number;
}

export interface RemissionRecord {
  id: string;
  number: number;
  branchId: string;
  customerId: string;
  customerName: string;
  customerDocument: string;
  date: Date;
  status: RemissionStatus;
  observation: string | null;
  subtotal: number;
  taxTotal: number;
  total: number;
  costTotal: number;
  manualInvoiceId: string | null;
  createdAt: Date;
  items: RemissionItemRecord[];
}

export interface CreateRemissionData {
  id: string;
  branchId: string;
  customerId: string;
  date: Date;
  observation: string | null;
  subtotal: number;
  taxTotal: number;
  total: number;
  costTotal: number;
  createdByUserId: string;
  items: Omit<RemissionItemRecord, "id">[];
}

export interface IRemissionRepository {
  /** Asigna el consecutivo de la empresa (RM-1, RM-2...) dentro de la misma transaccion. */
  create(data: CreateRemissionData): Promise<RemissionRecord>;
  list(filter: { status?: RemissionStatus; customerId?: string }): Promise<RemissionRecord[]>;
  findByIdOrThrow(id: string): Promise<RemissionRecord>;
  /** Solo si sigue PENDING; false si ya no lo estaba (otro usuario la facturo o anulo). */
  markInvoiced(id: string, manualInvoiceId: string): Promise<boolean>;
  markCancelled(id: string): Promise<boolean>;
}

/** Puerto hacia inventario (PrismaDocumentStockIssuer). */
export interface IRemissionStockIssuer {
  issue(params: {
    branchId: string;
    lines: { productId: string; quantity: number; unitCost?: number }[];
    direction: "OUT" | "IN";
    reference: { type: string; id: string };
    userId: string;
  }): Promise<{ unitCosts: number[]; totalCost: number }>;
}

export const remissionLabel = (n: number) => `RM-${n}`;
