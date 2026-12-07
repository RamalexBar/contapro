import { z } from "zod";
import { createManualInvoiceSchema } from "../../manual-invoicing/interfaces/manual-invoicing.validators";

export const createNumberingResolutionSchema = z.object({
  branchId: z.string().uuid().optional(),
  documentType: z.enum(["FACTURA_VENTA", "NOTA_CREDITO", "NOTA_DEBITO", "DOCUMENTO_SOPORTE"]).optional(),
  resolutionNumber: z.string().min(1),
  prefix: z.string().min(1),
  rangeFrom: z.number().int().positive(),
  rangeTo: z.number().int().positive(),
  validFrom: z.coerce.date(),
  validUntil: z.coerce.date(),
  /** Siguiente numero a usar, cuando la resolucion ya se uso con otro proveedor (ej. ultima factura
   * hecha en Siigo + 1). Sin el, la primera factura es rangeFrom. */
  nextNumber: z.number().int().positive().optional(),
});

// Ver README, seccion "Proveedor tecnologico (Factus API)". No pide numberingRangeId -- lo
// provisiona solo SetElectronicInvoicingProviderUseCase (ver factus-account-provisioner.ts).
export const setElectronicInvoicingProviderSchema = z.object({
  provider: z.enum(["DIRECT", "FACTUS"]),
  factusCredentials: z
    .object({
      clientId: z.string().min(1),
      clientSecret: z.string().min(1),
      email: z.string().email(),
      password: z.string().min(1),
    })
    .optional(),
});

/** Copias de la factura por correo: el formato de cada correo se valida en el caso de uso. */
export const sendInvoiceEmailSchema = z.object({
  emails: z.array(z.string().max(254)).min(1).max(10),
});

/** Vista previa en PDF de una factura de «Factura electronica» antes de crearla: lo mismo que se
 * enviaria al crear, mas los datos del cliente nuevo (que todavia no existe en la base). */
export const previewManualInvoiceSchema = createManualInvoiceSchema.extend({
  branchId: z.string().uuid().optional(),
  newCustomer: z
    .object({ name: z.string().trim().min(1), documentType: z.string().optional(), documentNumber: z.string().trim().min(1) })
    .optional(),
});

/** Reenvio de una factura manual rechazada, opcionalmente con descripciones corregidas. */
export const resubmitManualInvoiceSchema = z.object({
  descriptionFixes: z
    .array(z.object({ from: z.string().min(1), to: z.string().trim().min(1).max(250, "La descripción no puede pasar de 250 caracteres") }))
    .max(200)
    .optional(),
});
