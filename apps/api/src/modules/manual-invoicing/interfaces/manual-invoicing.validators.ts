import { z } from "zod";

export const createManualInvoiceSchema = z.object({
  branchId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  /** Vencimiento de la cuenta por cobrar (con cliente; por defecto 30 dias). */
  dueDate: z.coerce.date().optional(),
  /** CASH = contado, CREDIT = a credito (exige cliente). Por defecto: CREDIT con cliente, CASH sin el. */
  paymentForm: z.enum(["CASH", "CREDIT"]).optional(),
  /** Medio de pago de contado. */
  paymentMethod: z.enum(["CASH", "TRANSFER", "CARD"]).optional(),
  /** Observaciones (Factus acepta hasta 250 caracteres). */
  observation: z.string().trim().max(250).optional(),
  /** Factura que nace de una remision pendiente (queda facturada). */
  remissionId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        // Factus/DIAN rechazan el nombre de un renglon con mas de 250 caracteres.
        description: z.string().trim().min(1).max(250, "La descripción de cada línea puede tener máximo 250 caracteres (límite de la DIAN)"),
        quantity: z.number().positive(),
        unitPrice: z.number().nonnegative(),
        taxPercent: z.number().min(0).max(100),
      })
    )
    .min(1),
});

/** Anulacion con nota credito (concepto DIAN 2). */
export const voidManualInvoiceSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});
