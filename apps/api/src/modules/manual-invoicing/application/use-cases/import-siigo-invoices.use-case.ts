import type { ImportSiigoInvoicesInput, ImportSiigoInvoicesResult, SiigoInvoiceInput } from "@erp/shared-types";
import type { AuditService } from "../../../audit/application/audit.service";
import { normalizeDocument, type ISiigoThirdPartyDirectory } from "../../../accounting/domain/siigo-third-party-directory";
import type { ManualInvoicePaymentMethod } from "../../domain/manual-invoice.repository";
import type { ISiigoInvoiceImportStore } from "../../domain/siigo-invoice-import.store";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "FV-3-561" -> { prefix: "FV-3", number: 561 }. */
function splitReference(reference: string): { prefix: string; number: number } | null {
  const m = /^(.*)-(\d+)$/.exec(reference.trim());
  return m ? { prefix: m[1]!.toUpperCase(), number: Number(m[2]) } : null;
}

const normalizeRef = (r: string) => r.trim().toUpperCase().replace(/\s+/g, "");

/** Siigo escapa dos veces el texto ("&amp;quot;"): se deja legible. */
export function cleanSiigoText(value: string): string {
  let text = value;
  for (let i = 0; i < 2; i++) {
    text = text
      .replace(/&quot;?/g, '"')
      .replace(/&apos;?/g, "'")
      .replace(/&lt;?/g, "<")
      .replace(/&gt;?/g, ">")
      .replace(/&amp;/g, "&");
  }
  return text.replace(/\s+/g, " ").trim();
}

function paymentMethodFor(name: string | undefined): ManualInvoicePaymentMethod {
  const n = (name ?? "").toLowerCase();
  if (n.includes("efectivo") || n.includes("caja")) return "CASH";
  if (n.includes("tarjeta") || n.includes("datafono")) return "CARD";
  return "TRANSFER";
}

/**
 * Trae las facturas de venta historicas de Siigo como facturas de verdad en «Factura electronica» (con cliente, lineas,
 * IVA, vencimiento y vendedor), no solo como comprobantes contables:
 *
 * - **No se vuelven a contabilizar**: cada factura se amarra al comprobante que ya trajo el importador contable de
 *   Siigo (mismo numero "FV-3-561"); los saldos, que ya cuadran con Siigo, no cambian.
 * - **No se envian a la DIAN**: ya existen alla. Con la lista de CUFE del portal de Siigo quedan como aceptadas; las que
 *   caen dentro del rango de esa lista pero no aparecen en ella quedan como "no enviadas a la DIAN" y no cuentan como venta
 *   en los informes. Si la lista esta completa (cufeListComplete), tambien las que quedan por fuera del rango (ej.
 *   FV-3-562, la ultima de Siigo, que nunca llego a la DIAN).
 * - Reimportar no duplica (numero unico por empresa). El cliente se busca por documento y se crea si no existe.
 */
export class ImportSiigoInvoicesUseCase {
  constructor(
    private readonly store: ISiigoInvoiceImportStore,
    private readonly directory: ISiigoThirdPartyDirectory,
    private readonly audit: AuditService
  ) {}

  async execute(input: ImportSiigoInvoicesInput, ctx: { branchId: string; userId: string }): Promise<ImportSiigoInvoicesResult> {
    const result: ImportSiigoInvoicesResult = {
      dryRun: input.dryRun,
      total: input.invoices.length,
      created: 0,
      alreadyImported: 0,
      customersCreated: 0,
      withoutJournal: [],
      withCufe: 0,
      notSent: [],
      totalMismatches: [],
      errors: [],
    };

    const references = input.invoices.map((i) => normalizeRef(i.reference));
    const [existing, journals, index] = await Promise.all([
      this.store.existingExternalNumbers(references),
      this.store.journalEntryIdsByReference(references),
      this.directory.loadIndex(),
    ]);

    // Lista de CUFE: por numero, y el rango de consecutivos que cubre por prefijo.
    const cufeByRef = new Map(input.cufes.map((c) => [normalizeRef(c.reference), c]));
    const ranges = new Map<string, { min: number; max: number }>();
    for (const c of input.cufes) {
      const parts = splitReference(c.reference);
      if (!parts) continue;
      const r = ranges.get(parts.prefix);
      ranges.set(parts.prefix, r ? { min: Math.min(r.min, parts.number), max: Math.max(r.max, parts.number) } : { min: parts.number, max: parts.number });
    }

    const createdCustomers = new Map<string, string>();
    const seen = new Set<string>();
    for (const invoice of input.invoices) {
      const reference = normalizeRef(invoice.reference);
      if (existing.has(reference) || seen.has(reference)) {
        result.alreadyImported++;
        continue;
      }
      seen.add(reference);
      try {
        const lines = invoice.items.map((item) => ({
          description: cleanSiigoText(item.description) || "(sin descripción)",
          quantity: item.quantity,
          unitPrice: item.quantity !== 0 ? round2((item.total - item.taxAmount) / item.quantity) : item.unitPrice,
          taxPercent: item.taxPercent,
          taxType: item.taxPercent > 0 ? "IVA" : "EXCLUDED",
          taxAmount: round2(item.taxAmount),
          total: round2(item.total),
        }));
        const total = round2(lines.reduce((s, l) => s + l.total, 0));
        const taxTotal = round2(lines.reduce((s, l) => s + l.taxAmount, 0));
        if (invoice.total != null && Math.abs(invoice.total - total) > 1) {
          result.totalMismatches.push({ reference, lines: total, siigo: invoice.total });
        }

        const cufe = cufeByRef.get(reference);
        const parts = splitReference(reference);
        const range = parts ? ranges.get(parts.prefix) : undefined;
        const notSent =
          !cufe && !!range && !!parts && (input.cufeListComplete || (parts.number >= range.min && parts.number <= range.max));
        if (cufe) result.withCufe++;
        if (notSent) result.notSent.push(reference);

        const journalEntryId = journals.get(reference) ?? null;
        if (!journalEntryId) result.withoutJournal.push(reference);

        const customerId = await this.customerFor(invoice, index.customers, createdCustomers, input.dryRun, result);

        if (!input.dryRun) {
          const issueDate = new Date(`${invoice.issueDate}T12:00:00-05:00`);
          const dueDate = invoice.dueDate ? new Date(`${invoice.dueDate}T12:00:00-05:00`) : null;
          const credit = !!invoice.dueDate && invoice.dueDate > invoice.issueDate;
          await this.store.createImported({
            branchId: ctx.branchId,
            customerId: customerId!,
            createdByUserId: ctx.userId,
            issueDate,
            dueDate,
            subtotal: round2(total - taxTotal),
            taxTotal,
            total,
            paymentForm: credit ? "CREDIT" : "CASH",
            paymentMethod: credit ? null : paymentMethodFor(invoice.paymentMethodName),
            observation: invoice.observation ? cleanSiigoText(invoice.observation) : null,
            externalNumber: reference,
            dianNumber: cufe?.dianNumber ?? null,
            cufe: cufe?.cufe ?? null,
            importedDianStatus: cufe ? "ACCEPTED" : notSent ? "NOT_SENT" : null,
            externalSellerName: invoice.sellerName?.trim() || null,
            journalEntryId,
            items: lines,
          });
        }
        result.created++;
      } catch (err) {
        result.errors.push({ reference, message: err instanceof Error ? err.message : "No se pudo importar" });
      }
    }

    if (!input.dryRun && result.created > 0) {
      await this.audit.record({
        action: "SIIGO_INVOICES_IMPORTED",
        entityType: "ManualInvoice",
        entityId: "SIIGO",
        description: `Importadas ${result.created} facturas de venta de Siigo (${result.alreadyImported} ya existian, ${result.customersCreated} clientes nuevos)`,
      });
    }
    return result;
  }

  private async customerFor(
    invoice: SiigoInvoiceInput,
    customers: Map<string, string>,
    created: Map<string, string>,
    dryRun: boolean,
    result: ImportSiigoInvoicesResult
  ): Promise<string | null> {
    const document = normalizeDocument(invoice.customerDocument);
    if (!document) throw new Error(`Cliente sin documento: ${invoice.customerName}`);
    const known = customers.get(document) ?? created.get(document);
    if (known) return known;
    result.customersCreated++;
    const id = dryRun ? `dry:${document}` : await this.directory.createCustomer({ document, name: cleanSiigoText(invoice.customerName) });
    created.set(document, id);
    return id;
  }
}
