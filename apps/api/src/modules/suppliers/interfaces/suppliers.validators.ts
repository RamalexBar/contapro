import { z } from "zod";
import { withholdingApplicationSchema } from "@erp/shared-types";

// ~13MB en base64 (base64 pesa ~4/3 del binario, asi que esto son ~10MB reales) -- generoso para
// una foto de celular o un PDF escaneado de una sola factura, con margen bajo el limite de 20mb
// del body JSON completo (ver express.json({ limit }) en app.ts).
const MAX_INVOICE_BASE64_LENGTH = 13_000_000;

// Foto/PDF se leen con IA; XML/ZIP de la DIAN se leen exactos, sin IA. Los navegadores en Windows
// mandan "text/xml" y "application/x-zip-compressed": se normalizan aqui.
const PURCHASE_INVOICE_MEDIA_TYPES: Record<string, "image/jpeg" | "image/png" | "image/webp" | "application/pdf" | "application/xml" | "application/zip"> = {
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "application/pdf": "application/pdf",
  "application/xml": "application/xml",
  "text/xml": "application/xml",
  "application/zip": "application/zip",
  "application/x-zip-compressed": "application/zip",
};

export const extractPurchaseInvoiceSchema = z.object({
  fileBase64: z.string().min(1).max(MAX_INVOICE_BASE64_LENGTH),
  mediaType: z
    .string()
    .refine((t) => t in PURCHASE_INVOICE_MEDIA_TYPES, "Suba una foto (JPG/PNG/WEBP), un PDF, o el XML/ZIP de la factura electrónica.")
    .transform((t) => PURCHASE_INVOICE_MEDIA_TYPES[t]),
});

export const createSupplierSchema = z.object({
  name: z.string().min(2),
  nit: z.string().min(3),
  contactName: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  address: z.string().optional(),
  isObligatedToInvoice: z.boolean().optional(),
  // Item 37 de docs/ALCANCE.md (informacion exogena DIAN) -- default "NIT" a nivel de schema si
  // se omite.
  documentType: z.enum(["NIT", "CC", "CE"]).optional(),
  municipalityCode: z.string().optional(),
  incomeTaxDeclarant: z.boolean().optional(),
  simpleTaxRegime: z.boolean().optional(),
  selfWithholder: z.boolean().optional(),
  largeTaxpayer: z.boolean().optional(),
});

export const updateSupplierSchema = createSupplierSchema.partial();

// Renglon de la factura que entra al inventario junto con la compra (ver CreatePurchaseUseCase):
// un producto existente o uno nuevo que se crea en el mismo paso, nunca los dos.
const purchaseItemSchema = z
  .object({
    productId: z.string().uuid().optional(),
    newProduct: z
      .object({
        name: z.string().trim().min(1, "Falta el nombre del producto nuevo"),
        salePrice: z.number().nonnegative(),
        taxRate: z.number().min(0).max(100).optional(),
        barcode: z.string().trim().optional(),
        unit: z.string().trim().optional(),
      })
      .optional(),
    quantity: z.number().positive(),
    unitCost: z.number().nonnegative(),
  })
  .refine((item) => Boolean(item.productId) !== Boolean(item.newProduct), {
    message: "Cada renglon debe tener un producto existente o uno nuevo, no ambos",
  });

const purchaseObjectSchema = z
  .object({
    branchId: z.string().uuid(),
    supplierId: z.string().uuid(),
    invoiceNumber: z.string().min(1),
    subtotal: z.number().nonnegative(),
    taxTotal: z.number().nonnegative().default(0),
    total: z.number().positive(),
    dueDate: z.coerce.date(),
    withholdings: z.array(withholdingApplicationSchema).default([]),
    // Multi-moneda informativa (item 33 de docs/ALCANCE.md) -- ver createSaleSchema en
    // @erp/shared-types, mismo criterio.
    currency: z.string().length(3).toUpperCase().default("COP"),
    exchangeRate: z.number().positive().default(1),
    items: z.array(purchaseItemSchema).max(500).optional(),
    // Servicio o gasto (no mercancia): la compra se contabiliza a la cuenta de esta categoria de gasto.
    expenseCategoryId: z.string().uuid().optional(),
    // O directamente una cuenta del PUC de costo o gasto (clases 5, 6 o 7) que reciba movimientos,
    // como en Siigo -- ej. 73959502 Servicios de estampado. Tiene prioridad sobre expenseCategoryId.
    destinationAccountId: z.string().uuid().optional(),
    // Varias cuentas de costo o gasto, una por renglon (como Siigo: "Gasto / Cuenta contable"),
    // cada una con su retencion. Tiene prioridad sobre destinationAccountId.
    expenseLines: z
      .array(
        z.object({
          accountId: z.string().uuid(),
          description: z.string().trim().min(1).max(300),
          quantity: z.number().positive(),
          unitPrice: z.number().positive(),
          withholdingConceptId: z.string().uuid().optional(),
        })
      )
      .min(1)
      .max(100)
      .optional(),
    // Forma de pago (como Siigo). Sin ella: a credito en 2205, igual que siempre.
    payment: z
      .object({
        form: z.enum(["CREDIT", "CASH", "BANK"]),
        payableAccountId: z.string().uuid().optional(),
        cashAccountId: z.string().uuid().optional(),
        bankAccountId: z.string().uuid().optional(),
      })
      .optional(),
    // Fecha real de la compra si se registra despues (aaaa-mm-dd). Vacia = hoy.
    date: z.coerce.date().optional(),
    // CUFE de la factura electronica del proveedor (importada del XML): habilita los eventos RADIAN.
    cufe: z.string().trim().regex(/^[0-9a-fA-F]{40,200}$/, "CUFE invalido").optional(),
    // Cuentas cambiadas en «Ver contabilizacion»: clave del renglon (gasto:0, iva, pagar, ret:...) -> cuenta.
    accountOverrides: z.record(z.string().regex(/^[a-z]+(:[A-Za-z0-9]+)?$/), z.string().uuid()).optional(),
  });

const requireExchangeRate = <T extends { currency: string; exchangeRate: number }>(v: T) => v.currency === "COP" || v.exchangeRate !== 1;
const exchangeRateMessage = { message: "Debes indicar la tasa de cambio (TRM) cuando la moneda no es COP", path: ["exchangeRate"] };

export const createPurchaseSchema = purchaseObjectSchema.refine(requireExchangeRate, exchangeRateMessage);

// «Ver contabilizacion»: lo mismo que crear la compra, pero el proveedor puede no existir todavia
// (empleado o proveedor rapido): entonces llegan solo sus datos tributarios.
export const previewPurchaseSchema = purchaseObjectSchema
  .extend({
    supplierId: z.string().uuid().optional(),
    supplierProfile: z.object({ incomeTaxDeclarant: z.boolean(), simpleTaxRegime: z.boolean() }).optional(),
  })
  .refine(requireExchangeRate, exchangeRateMessage);

const purchaseOrderItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().positive(),
  unitCost: z.number().nonnegative(),
});

export const createPurchaseOrderSchema = z.object({
  branchId: z.string().uuid(),
  supplierId: z.string().uuid(),
  expectedDate: z.coerce.date().optional(),
  items: z.array(purchaseOrderItemSchema).min(1),
});

const goodsReceiptItemSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.number().positive(),
  unitCost: z.number().nonnegative(),
  batchNumber: z.string().optional(),
  expirationDate: z.coerce.date().optional(),
});

export const receiveGoodsSchema = z.object({
  branchId: z.string().uuid(),
  supplierId: z.string().uuid(),
  purchaseOrderId: z.string().uuid().optional(),
  items: z.array(goodsReceiptItemSchema).min(1),
});

export const registerSupplierPaymentSchema = z.object({
  amount: z.number().positive(),
  method: z.enum(["CASH", "CARD", "TRANSFER", "MIXED"]),
  /** Banco (modulo Bancos) por donde sale/entra la plata cuando no es efectivo -- su subcuenta 1110xx. */
  bankAccountId: z.string().uuid().optional(),
});
