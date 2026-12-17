import { z } from "zod";

export {
  createAccountSchema,
  updateAccountSchema,
  importChartOfAccountsSchema,
  importSiigoEntriesSchema,
  createJournalEntrySchema,
  createBankAccountSchema,
  linkBankLedgerAccountSchema,
  registerBankTransactionSchema,
  startBankReconciliationSchema,
  matchBankReconciliationItemSchema,
  createWithholdingConceptSchema,
  updateWithholdingConceptSchema,
  createCostCenterSchema,
  updateCostCenterSchema,
} from "@erp/shared-types";

// Mismo limite y razonamiento que MAX_INVOICE_BASE64_LENGTH en suppliers.validators.ts: cubre una
// foto de celular o un PDF escaneado de un extracto de varias paginas, con margen bajo el limite
// de 20mb del body JSON completo (ver express.json({ limit }) en app.ts).
const MAX_STATEMENT_BASE64_LENGTH = 13_000_000;

export const extractBankStatementSchema = z.object({
  fileBase64: z.string().min(1).max(MAX_STATEMENT_BASE64_LENGTH),
  mediaType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]),
});

/** "Corregir asiento" (POST /journal-entries/:id/correct): mismas lineas que un comprobante nuevo
 * mas el motivo, que queda en la auditoria. La fecha solo aplica a comprobantes manuales. */
export const correctJournalEntrySchema = z.object({
  date: z.coerce.date().optional(),
  description: z.string().trim().min(1),
  costCenterId: z.string().uuid().optional(),
  lines: z
    .array(
      z.object({
        accountId: z.string().uuid(),
        debit: z.number().min(0),
        credit: z.number().min(0),
        description: z.string().optional(),
      })
    )
    .min(2),
  reason: z.string().trim().min(3, "Escriba el motivo de la correccion").max(500),
});
