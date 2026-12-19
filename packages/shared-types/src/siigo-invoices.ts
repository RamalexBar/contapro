import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD");

/** Factura de venta historica de Siigo, armada en la web desde "Movimiento ventas y compras". */
export const siigoInvoiceSchema = z.object({
  /** Numero de comprobante Siigo, ej. "FV-3-561". */
  reference: z.string().min(3).max(40),
  issueDate: date,
  dueDate: date.optional(),
  customerDocument: z.string().min(3).max(30),
  customerName: z.string().min(1).max(200),
  sellerName: z.string().max(120).optional(),
  /** "Forma pago" de Siigo (Transferencia, DaviBank, Efectivo...). */
  paymentMethodName: z.string().max(80).optional(),
  observation: z.string().max(2000).optional(),
  /** Total de la factura segun Siigo (fila "Formas de pago"), para verificar las lineas. */
  total: z.number().optional(),
  items: z
    .array(
      z.object({
        description: z.string().min(1).max(1000),
        quantity: z.number(),
        unitPrice: z.number(),
        discount: z.number().default(0),
        taxPercent: z.number().min(0).max(100).default(0),
        taxAmount: z.number().default(0),
        /** Total de la linea con IVA, como lo trae Siigo. */
        total: z.number(),
      })
    )
    .min(1)
    .max(500),
});
export type SiigoInvoiceInput = z.infer<typeof siigoInvoiceSchema>;

export const importSiigoInvoicesSchema = z.object({
  invoices: z.array(siigoInvoiceSchema).min(1, "No hay facturas para importar").max(500, "Maximo 500 facturas por lote"),
  /** Facturas que la DIAN tiene (CUFE leido del portal de Siigo). Opcional. */
  cufes: z
    .array(z.object({ reference: z.string().min(3).max(40), cufe: z.string().min(20).max(200), dianNumber: z.string().max(40).optional() }))
    .max(5000)
    .default([]),
  /** La lista de CUFE cubre todas las facturas: las que no tengan CUFE (de los mismos prefijos) nunca llegaron a la DIAN. */
  cufeListComplete: z.boolean().default(false),
  dryRun: z.boolean().default(false),
});
export type ImportSiigoInvoicesInput = z.infer<typeof importSiigoInvoicesSchema>;

export interface ImportSiigoInvoicesResult {
  dryRun: boolean;
  total: number;
  created: number;
  alreadyImported: number;
  customersCreated: number;
  /** Facturas sin comprobante contable de Siigo ya importado (no quedan amarradas a la contabilidad). */
  withoutJournal: string[];
  /** Con CUFE (aceptadas por la DIAN). */
  withCufe: number;
  /** Dentro del rango de la lista de CUFE pero sin CUFE: nunca llegaron a la DIAN. */
  notSent: string[];
  /** Facturas cuyas lineas no suman el total de Siigo. */
  totalMismatches: { reference: string; lines: number; siigo: number }[];
  errors: { reference: string; message: string }[];
}
