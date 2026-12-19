import type { AuditService } from "../../../audit/application/audit.service";
import { normalizeDocument, type ISiigoThirdPartyDirectory } from "../../../accounting/domain/siigo-third-party-directory";
import type { ISiigoPurchaseImportStore, SiigoLedgerEntry, SiigoLedgerLine } from "../../domain/siigo-purchase-import.store";

const round2 = (n: number) => Math.round(n * 100) / 100;
const isPayable = (code: string) => code.startsWith("22");
const isTax = (code: string) => code.startsWith("2408") || code.startsWith("2495");
const isRetention = (code: string) => /^236[5-8]/.test(code);

/** "I5K-7310890 Cuota: 1 Fecha: 20/01/2026" -> { invoice: "I5K-7310890", due: 2026-01-20 }. */
export function parseSiigoInstallment(description: string | null): { invoice: string; due: string | null } {
  const text = (description ?? "").trim();
  // Sin "Cuota" no es el detalle de una cuota (ej. "Cajas menores"): no trae numero de factura.
  const invoice = /\sCuota\s*:/i.test(text) ? text.split(/\s+Cuota\s*:/i)[0]!.trim() : "";
  const m = /(?:Fecha|Date)\s*:\s*(\d{2})\/(\d{2})\/(\d{4})/i.exec(text);
  return { invoice, due: m ? `${m[3]}-${m[2]}-${m[1]}` : null };
}

const normInvoice = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

export interface SiigoPurchaseDraft {
  reference: string;
  journalEntryId: string;
  branchId: string;
  date: Date;
  dueDate: Date;
  invoiceNumber: string;
  supplier: NonNullable<SiigoLedgerLine["thirdParty"]>;
  subtotal: number;
  taxTotal: number;
  retentionTotal: number;
  total: number;
  payable: number;
  payableAccountId: string | null;
  payments: { externalNumber: string; journalEntryId: string; amount: number; method: string; paidAt: Date }[];
}

export interface SiigoPurchaseBuild {
  purchases: SiigoPurchaseDraft[];
  /** Pagos (RP) que no se pudieron amarrar a una compra: anticipos, pagos de algo que no es una compra importada... */
  unmatchedPayments: { reference: string; supplierName: string; invoice: string; amount: number }[];
  skipped: { reference: string; reason: string }[];
}

/**
 * Arma las compras y sus pagos a partir de los comprobantes de Siigo que ya estan en la contabilidad:
 *
 * - FC (factura de compra) y DS (documento soporte): debitos = gasto/costo + IVA (2408/2495); creditos 22xx =
 *   cuenta por pagar (su detalle "I5K-7310890 Cuota: 1 Fecha: 20/01/2026" da la factura del proveedor y el
 *   vencimiento); creditos 2365-2368 = retenciones.
 * - RP (recibo de pago): cada debito a una 22xx paga la compra del mismo proveedor con ese numero de factura;
 *   el credito a 1105 lo marca como efectivo, si no es transferencia. Si la compra no trae numero (el importador
 *   contable guardo la descripcion de Siigo, ej. "Cajas menores"), se amarra por proveedor y valor: la compra mas
 *   antigua con ese saldo exacto, si no la mas antigua que lo alcance; y la compra toma el numero de factura del pago.
 */
export function buildSiigoPurchases(entries: SiigoLedgerEntry[]): SiigoPurchaseBuild {
  const result: SiigoPurchaseBuild = { purchases: [], unmatchedPayments: [], skipped: [] };
  const prefix = (ref: string) => ref.split("-")[0]!.toUpperCase();
  const byKey = new Map<string, SiigoPurchaseDraft>();
  const bySupplier = new Map<string, SiigoPurchaseDraft[]>();
  const knownInvoice = new Set<SiigoPurchaseDraft>();
  const sorted = [...entries].sort((a, b) => a.date.getTime() - b.date.getTime() || a.reference.localeCompare(b.reference));

  for (const e of sorted.filter((x) => prefix(x.reference) !== "RP")) {
    const debits = e.lines.filter((l) => l.debit > 0);
    const payableLines = e.lines.filter((l) => l.credit > 0 && isPayable(l.accountCode));
    const total = round2(debits.reduce((s, l) => s + l.debit, 0));
    if (total <= 0) {
      result.skipped.push({ reference: e.reference, reason: "sin valor" });
      continue;
    }
    const supplier = (payableLines[0] ?? e.lines.find((l) => l.thirdParty))?.thirdParty ?? null;
    if (!supplier) {
      result.skipped.push({ reference: e.reference, reason: "sin proveedor" });
      continue;
    }
    const main = [...payableLines].sort((a, b) => b.credit - a.credit)[0];
    const { invoice, due } = parseSiigoInstallment(main?.description ?? null);
    const taxTotal = round2(debits.filter((l) => isTax(l.accountCode)).reduce((s, l) => s + l.debit, 0));
    const draft: SiigoPurchaseDraft = {
      reference: e.reference,
      journalEntryId: e.journalEntryId,
      branchId: e.branchId,
      date: e.date,
      dueDate: due ? new Date(`${due}T12:00:00-05:00`) : e.date,
      invoiceNumber: invoice || e.reference,
      supplier,
      subtotal: round2(total - taxTotal),
      taxTotal,
      retentionTotal: round2(e.lines.filter((l) => l.credit > 0 && isRetention(l.accountCode)).reduce((s, l) => s + l.credit, 0)),
      total,
      payable: round2(payableLines.reduce((s, l) => s + l.credit, 0)),
      payableAccountId: main?.accountId ?? null,
      payments: [],
    };
    result.purchases.push(draft);
    const doc = normalizeDocument(supplier.document);
    bySupplier.set(doc, [...(bySupplier.get(doc) ?? []), draft]);
    if (invoice) {
      knownInvoice.add(draft);
      byKey.set(`${doc}|${normInvoice(invoice)}`, draft);
    }
  }

  const remaining = (p: SiigoPurchaseDraft) => round2(p.payable - p.payments.reduce((s, x) => s + x.amount, 0));
  for (const e of sorted.filter((x) => prefix(x.reference) === "RP")) {
    const method = e.lines.some((l) => l.credit > 0 && l.accountCode.startsWith("1105")) ? "CASH" : "TRANSFER";
    for (const line of e.lines.filter((l) => l.debit > 0 && isPayable(l.accountCode))) {
      const { invoice } = parseSiigoInstallment(line.description);
      const doc = line.thirdParty ? normalizeDocument(line.thirdParty.document) : "";
      let target = invoice ? byKey.get(`${doc}|${normInvoice(invoice)}`) : undefined;
      if (target && remaining(target) + 0.01 < line.debit) target = undefined;
      if (!target) {
        // Compra sin numero de factura (el importador contable guardo "Cajas menores"): por proveedor y valor.
        const open = (bySupplier.get(doc) ?? []).filter((p) => !knownInvoice.has(p) && p.date <= e.date && remaining(p) + 0.01 >= line.debit);
        target = open.find((p) => Math.abs(remaining(p) - line.debit) <= 0.01) ?? open[0];
        if (target && invoice) {
          target.invoiceNumber = invoice;
          knownInvoice.add(target);
          byKey.set(`${doc}|${normInvoice(invoice)}`, target);
        }
      }
      if (!target) {
        result.unmatchedPayments.push({ reference: e.reference, supplierName: line.thirdParty?.name ?? "", invoice, amount: line.debit });
        continue;
      }
      target.payments.push({ externalNumber: e.reference, journalEntryId: e.journalEntryId, amount: line.debit, method, paidAt: e.date });
    }
  }
  return result;
}

export interface ImportSiigoPurchasesResult {
  dryRun: boolean;
  purchases: number;
  created: number;
  alreadyImported: number;
  payments: number;
  paidInFull: number;
  openPayables: number;
  openBalance: number;
  suppliersCreated: number;
  unmatchedPayments: SiigoPurchaseBuild["unmatchedPayments"];
  skipped: SiigoPurchaseBuild["skipped"];
  errors: { reference: string; message: string }[];
}

/**
 * Trae las compras (FC/DS) y pagos a proveedores (RP) historicos de Siigo como documentos de Contapro -- compra
 * con su cuenta por pagar y sus abonos -- a partir de los comprobantes que ya cargo «Importar de Siigo» en
 * Contabilidad. No recontabiliza nada (cada documento queda amarrado a su comprobante importado) y reimportar no
 * duplica. La cuenta por pagar recuerda su cuenta de pasivo de Siigo (229999), asi que un abono que se registre
 * despues en Contapro baja esa misma cuenta.
 */
export class ImportSiigoPurchasesUseCase {
  constructor(
    private readonly store: ISiigoPurchaseImportStore,
    private readonly directory: ISiigoThirdPartyDirectory,
    private readonly audit: Pick<AuditService, "record">
  ) {}

  async execute(input: { dryRun: boolean }, ctx: { userId: string }): Promise<ImportSiigoPurchasesResult> {
    const [entries, existing, index] = await Promise.all([
      this.store.loadEntries(["FC", "DS", "RP"]),
      this.store.existingPurchaseNumbers(),
      this.directory.loadIndex(),
    ]);
    const build = buildSiigoPurchases(entries);
    const result: ImportSiigoPurchasesResult = {
      dryRun: input.dryRun,
      purchases: build.purchases.length,
      created: 0,
      alreadyImported: 0,
      payments: 0,
      paidInFull: 0,
      openPayables: 0,
      openBalance: 0,
      suppliersCreated: 0,
      unmatchedPayments: build.unmatchedPayments,
      skipped: build.skipped,
      errors: [],
    };
    const created = new Map<string, string>();
    for (const p of build.purchases) {
      if (existing.has(p.reference.toUpperCase())) {
        result.alreadyImported++;
        continue;
      }
      try {
        const supplierId = await this.supplierFor(p.supplier, index.suppliers, created, input.dryRun, result);
        const paid = round2(p.payments.reduce((s, x) => s + x.amount, 0));
        if (p.payable - paid <= 0.005) result.paidInFull++;
        else {
          result.openPayables++;
          result.openBalance = round2(result.openBalance + p.payable - paid);
        }
        result.payments += p.payments.length;
        if (!input.dryRun) {
          await this.store.createImported(
            {
              branchId: p.branchId,
              supplierId,
              externalNumber: p.reference.toUpperCase(),
              invoiceNumber: p.invoiceNumber,
              date: p.date,
              dueDate: p.dueDate,
              subtotal: p.subtotal,
              taxTotal: p.taxTotal,
              retentionTotal: p.retentionTotal,
              total: p.total,
              journalEntryId: p.journalEntryId,
              payable: p.payable,
              payableAccountId: p.payableAccountId,
              payments: p.payments,
            },
            ctx.userId
          );
        }
        result.created++;
      } catch (err) {
        result.errors.push({ reference: p.reference, message: err instanceof Error ? err.message : "No se pudo importar" });
      }
    }
    if (!input.dryRun && result.created > 0) {
      await this.audit.record({
        action: "SIIGO_PURCHASES_IMPORTED",
        entityType: "Purchase",
        entityId: "SIIGO",
        description: `Importadas ${result.created} compras de Siigo con ${result.payments} pagos (${result.alreadyImported} ya existian)`,
      });
    }
    return result;
  }

  /** Proveedor por documento (las lineas de un empleado, ej. un documento soporte a la contadora, lo buscan o crean). */
  private async supplierFor(
    party: SiigoPurchaseDraft["supplier"],
    suppliers: Map<string, string>,
    created: Map<string, string>,
    dryRun: boolean,
    result: ImportSiigoPurchasesResult
  ): Promise<string> {
    if (party.type === "Supplier") return party.id;
    const document = normalizeDocument(party.document);
    if (!document) throw new Error(`Tercero sin documento: ${party.name}`);
    const known = suppliers.get(document) ?? created.get(document);
    if (known) return known;
    result.suppliersCreated++;
    const id = dryRun ? `dry:${document}` : await this.directory.createSupplier({ document, name: party.name });
    created.set(document, id);
    return id;
  }
}
