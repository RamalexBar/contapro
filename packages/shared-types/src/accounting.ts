import { z } from "zod";

export const accountTypeEnum = z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"]);

export const createAccountSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  type: accountTypeEnum,
  parentId: z.string().uuid().optional(),
  acceptsEntries: z.boolean().default(true),
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

/**
 * Importacion del plan de cuentas propio de la empresa desde Excel/CSV (catalogo NIIF o PUC
 * extendido, exportado de otro programa). Igual que la importacion de productos: el archivo se lee
 * en el navegador y aqui llegan solo codigo + nombre por fila, con su numero de fila real.
 */
export const importChartOfAccountsSchema = z.object({
  rows: z
    .array(z.object({ code: z.string(), name: z.string() }))
    .min(1, "El archivo no tiene cuentas")
    .max(10000, "Maximo 10.000 cuentas por archivo"),
  rowNumbers: z.array(z.number().int().positive()).optional(),
  dryRun: z.boolean().default(false),
});
export type ImportChartOfAccountsInput = z.infer<typeof importChartOfAccountsSchema>;

export interface ImportChartOfAccountsResult {
  dryRun: boolean;
  totalRows: number;
  /** Cuentas nuevas (no existian en Contapro). */
  created: number;
  /** Ya existian pero estaban inactivas en el catalogo PUC precargado. */
  activated: number;
  /** Subcuentas/auxiliares existentes cuyo nombre se cambio por el del archivo. */
  renamed: number;
  unchanged: number;
  /** Cuentas principales (clase/grupo/cuenta) cuyo nombre en el archivo es distinto: se conserva el
   * nombre PUC de Contapro porque son fijas, se informa para que el usuario lo sepa. */
  principalNamesKept: { code: string; fileName: string; currentName: string }[];
  /** Filas que no se importan pero no bloquean el resto (ej. cuentas de orden, clases 8 y 9). */
  skipped: { rowNumber: number; code: string; reason: string }[];
  errors: { rowNumber: number; messages: string[] }[];
}

/** Importacion de comprobantes historicos desde Siigo (reporte "Movimiento auxiliar por cuenta
 * contable en Excel"): la web agrupa las lineas por comprobante (ej. FC-1-305) y las manda por lotes. */
export const siigoEntryLineSchema = z.object({
  accountCode: z.string().min(1).max(20),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
  description: z.string().max(300).optional(),
  thirdPartyDocument: z.string().max(30).optional(),
  thirdPartyName: z.string().max(200).optional(),
});

export const importSiigoEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        reference: z.string().min(1).max(40),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha AAAA-MM-DD"),
        description: z.string().max(300).optional(),
        lines: z.array(siigoEntryLineSchema).min(2).max(500),
      })
    )
    .min(1, "No hay comprobantes para importar")
    .max(1000, "Maximo 1.000 comprobantes por lote"),
  dryRun: z.boolean().default(false),
});
export type ImportSiigoEntriesInput = z.infer<typeof importSiigoEntriesSchema>;

export interface ImportSiigoEntriesResult {
  dryRun: boolean;
  total: number;
  /** Comprobantes nuevos (o que se crearian, en dryRun). */
  created: number;
  /** Ya importados antes (mismo numero de comprobante Siigo): no se duplican. */
  alreadyImported: number;
  /** Terceros nuevos (o por crear, en dryRun) en Contapro. */
  customersCreated: number;
  suppliersCreated: number;
  /** Cuentas del archivo que no existen en el plan de cuentas: hay que crearlas antes. */
  missingAccounts: string[];
  errors: { reference: string; message: string }[];
}

export const updateAccountSchema = z.object({
  name: z.string().min(1),
});
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const journalEntryLineSchema = z
  .object({
    accountId: z.string().uuid(),
    debit: z.number().nonnegative().default(0),
    credit: z.number().nonnegative().default(0),
    description: z.string().optional(),
    /** Tercero de la linea (cliente, proveedor o empleado), como la columna «Tercero» del comprobante de
     * Siigo: sale en el Balance de prueba por tercero. Los dos o ninguno. */
    thirdPartyType: z.enum(["Customer", "Supplier", "Employee"]).optional(),
    thirdPartyId: z.string().uuid().optional(),
  })
  .refine((l) => Boolean(l.thirdPartyType) === Boolean(l.thirdPartyId), { message: "El tercero de la linea necesita tipo e id" });

export const createJournalEntrySchema = z.object({
  branchId: z.string().uuid().optional(),
  date: z.coerce.date(),
  description: z.string().min(1),
  lines: z.array(journalEntryLineSchema).min(2),
  // Item 34 de docs/ALCANCE.md (centros de costo) -- opcional, etiqueta el comprobante para poder
  // filtrar Estado de Resultados/Libro Mayor por el mismo id.
  costCenterId: z.string().uuid().optional(),
});
export type CreateJournalEntryInput = z.infer<typeof createJournalEntrySchema>;

export const createCostCenterSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
});
export type CreateCostCenterInput = z.infer<typeof createCostCenterSchema>;

export const updateCostCenterSchema = z.object({
  name: z.string().min(1).optional(),
});
export type UpdateCostCenterInput = z.infer<typeof updateCostCenterSchema>;

export const createBankAccountSchema = z.object({
  bankName: z.string().min(1),
  accountNumber: z.string().min(1),
  accountType: z.string().min(1),
  /** Subcuenta 1110xx ya existente para amarrar el banco; sin esto se le crea una nueva. */
  ledgerAccountId: z.string().uuid().optional(),
});
export const linkBankLedgerAccountSchema = z.object({ ledgerAccountId: z.string().uuid().optional() });
export type CreateBankAccountInput = z.infer<typeof createBankAccountSchema>;

export const registerBankTransactionSchema = z.object({
  date: z.coerce.date(),
  description: z.string().min(1),
  amount: z.number().positive(),
  type: z.enum(["DEBIT", "CREDIT"]),
});
export type RegisterBankTransactionInput = z.infer<typeof registerBankTransactionSchema>;

export const startBankReconciliationSchema = z.object({
  bankAccountId: z.string().uuid(),
  periodStart: z.coerce.date(),
  periodEnd: z.coerce.date(),
  statementBalance: z.number(),
  bookBalance: z.number(),
});
export type StartBankReconciliationInput = z.infer<typeof startBankReconciliationSchema>;

export const matchBankReconciliationItemSchema = z
  .object({
    bankTransactionId: z.string().uuid().optional(),
    journalEntryLineId: z.string().uuid().optional(),
  })
  .refine((data) => data.bankTransactionId || data.journalEntryLineId, {
    message: "Debes indicar bankTransactionId y/o journalEntryLineId",
  });
export type MatchBankReconciliationItemInput = z.infer<typeof matchBankReconciliationItemSchema>;

export const withholdingTypeEnum = z.enum(["RETEFUENTE", "RETEICA", "RETEIVA"]);

export const createWithholdingConceptSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  type: withholdingTypeEnum,
  ratePercent: z.number().min(0).max(100),
  // Item 37 de docs/ALCANCE.md (informacion exogena DIAN, formato 1003): codigo numerico DIAN de
  // concepto de retencion (ej. 1301 compras, 1302 servicios).
  dianConceptCode: z.string().optional(),
  /** Base minima en UVT desde la que se retiene (0 = desde cualquier valor). */
  minBaseUvt: z.number().min(0).max(100000).optional(),
  /** Tarifa si el proveedor no declara renta (null = la misma). */
  nonDeclarantRatePercent: z.number().min(0).max(100).nullable().optional(),
});
export type CreateWithholdingConceptInput = z.infer<typeof createWithholdingConceptSchema>;

export const updateWithholdingConceptSchema = z.object({
  name: z.string().min(1).optional(),
  ratePercent: z.number().min(0).max(100).optional(),
  dianConceptCode: z.string().optional(),
  minBaseUvt: z.number().min(0).max(100000).optional(),
  nonDeclarantRatePercent: z.number().min(0).max(100).nullable().optional(),
});
export type UpdateWithholdingConceptInput = z.infer<typeof updateWithholdingConceptSchema>;

/** Reusado por createSaleSchema (pos) y createPurchaseSchema (suppliers) -- el mismo shape aplica
 * en ambas direcciones, solo cambia que cuenta contable termina afectando (ver
 * post-sale-journal-entry.use-case.ts / post-purchase-journal-entry.use-case.ts). */
export const withholdingApplicationSchema = z.object({
  withholdingConceptId: z.string().uuid(),
  base: z.number().positive(),
});
export type WithholdingApplicationInput = z.infer<typeof withholdingApplicationSchema>;
