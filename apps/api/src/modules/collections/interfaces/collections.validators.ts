import { z } from "zod";

export const registerReceivablePaymentSchema = z.object({
  amount: z.number().positive(),
  method: z.enum(["CASH", "CARD", "TRANSFER"]),
  /** Banco (modulo Bancos) por donde sale/entra la plata cuando no es efectivo -- su subcuenta 1110xx. */
  bankAccountId: z.string().uuid().optional(),
});
export type RegisterReceivablePaymentInput = z.infer<typeof registerReceivablePaymentSchema>;

export const createReceivableCheckoutSchema = z.object({
  redirectUrl: z.string().url().optional(),
});
export type CreateReceivableCheckoutInput = z.infer<typeof createReceivableCheckoutSchema>;

export const adjustReceivableSchema = z.object({
  amount: z.number().positive(),
  reason: z.enum(["DISCOUNT", "ROUNDING", "WRITE_OFF"]),
  /** Otra cuenta en vez de la del motivo (ej. 1399 si se lleva provision de cartera). */
  accountId: z.string().uuid().optional(),
  note: z.string().max(120).optional(),
});
