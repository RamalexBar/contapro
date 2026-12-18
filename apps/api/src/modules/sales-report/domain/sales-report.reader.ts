/** Una linea vendida (o devuelta/anulada, en negativo) del punto de venta o de una factura electronica. */
export interface SalesLine {
  /** Fecha del documento, ya en hora de Colombia, AAAA-MM-DD. */
  date: string;
  source: "POS" | "FE";
  documentId: string;
  customerId: string | null;
  customerName: string | null;
  customerDocument: string | null;
  /** productId en el POS; en la factura electronica (lineas libres) la descripcion normalizada. */
  productKey: string;
  productName: string;
  sku: string | null;
  sellerId: string;
  sellerName: string;
  quantity: number;
  /** Venta antes de IVA, ya con descuentos. */
  subtotal: number;
  tax: number;
  total: number;
}

export interface SalesFilter {
  from: Date;
  to: Date;
  branchId?: string;
}

export interface ISalesLinesReader {
  listLines(filter: SalesFilter): Promise<SalesLine[]>;
}
