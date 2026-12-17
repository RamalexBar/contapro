import type { ImportSiigoEntriesInput, ImportSiigoEntriesResult } from "@erp/shared-types";
import { round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { CreateJournalEntryLineData, IJournalEntryRepository } from "../../domain/journal-entry.repository";
import {
  normalizeDocument,
  type ISiigoThirdPartyDirectory,
  type SiigoThirdPartyIndex,
} from "../../domain/siigo-third-party-directory";
import type { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";

export const SIIGO_IMPORT_SOURCE = "SiigoImport";
export const SIIGO_IMPORT_TYPE = "SIIGO";

/** Diferencia maxima por redondeo (Siigo maneja mas de 2 decimales) que se ajusta en la linea mayor. */
const MAX_ROUNDING_ADJUSTMENT = 0.05;

type Entry = ImportSiigoEntriesInput["entries"][number];
type Role = "Customer" | "Supplier";

/** Rol del tercero en Contapro segun el tipo de comprobante de Siigo (prefijo de "FV-1-305"):
 * FV factura de venta y RC recibo de caja -> cliente; FC compra, RP recibo de pago, DS documento
 * soporte -> proveedor. Los demas (CC comprobante contable, NC/ND...) se deciden por la cuenta. */
export function roleFor(reference: string, accountCode: string): Role {
  const prefix = reference.split("-")[0]!.toUpperCase();
  if (prefix === "FV" || prefix === "RC" || prefix === "NC") return "Customer";
  if (prefix === "FC" || prefix === "RP" || prefix === "DS" || prefix === "ND") return "Supplier";
  return /^(1305|41|2805)/.test(accountCode) ? "Customer" : "Supplier";
}

/**
 * Carga comprobantes historicos exportados de Siigo ("Movimiento auxiliar por cuenta contable en
 * Excel", agrupados por comprobante en la web) como comprobantes contabilizados de Contapro:
 *
 * - Cada comprobante de Siigo (ej. FC-1-305) queda como un comprobante tipo SIIGO con
 *   sourceType "SiigoImport" y sourceId = numero de Siigo. Importar dos veces el mismo archivo no
 *   duplica: los que ya existen se cuentan como `alreadyImported`.
 * - Cada linea conserva su tercero: empleado si el documento es de un empleado, si no cliente o
 *   proveedor segun `roleFor`. Los que no existen se crean (solo documento y nombre). Las lineas con
 *   el NIT de la propia empresa quedan sin tercero.
 * - Las cuentas deben existir antes (se cargan con el importador de plan de cuentas): si falta
 *   alguna no se aplica nada y se devuelve la lista en `missingAccounts`.
 * - Mismas reglas que un comprobante manual (periodo abierto, partida doble, cuenta activa), salvo
 *   la de "solo auxiliares": el historico ya viene contabilizado y se respeta tal cual.
 */
export class ImportSiigoEntriesUseCase {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly journalRepo: IJournalEntryRepository,
    private readonly createJournalEntry: CreateJournalEntryUseCase,
    private readonly directory: ISiigoThirdPartyDirectory,
    private readonly audit: AuditService
  ) {}

  async execute(input: ImportSiigoEntriesInput): Promise<ImportSiigoEntriesResult> {
    const result: ImportSiigoEntriesResult = {
      dryRun: input.dryRun,
      total: input.entries.length,
      created: 0,
      alreadyImported: 0,
      customersCreated: 0,
      suppliersCreated: 0,
      missingAccounts: [],
      errors: [],
    };

    const accountIdByCode = new Map((await this.accountRepo.list()).map((a) => [a.code, a.id]));
    const missing = new Set<string>();
    for (const entry of input.entries) {
      for (const line of entry.lines) if (!accountIdByCode.has(line.accountCode.trim())) missing.add(line.accountCode.trim());
    }
    if (missing.size > 0) {
      result.missingAccounts = [...missing].sort();
      return result;
    }

    const index = await this.directory.loadIndex();
    const pendingThirdParties = new Set<string>();
    const ctx = getTenantContext();

    for (const entry of input.entries) {
      try {
        if (await this.journalRepo.findBySource(SIIGO_IMPORT_SOURCE, entry.reference)) {
          result.alreadyImported += 1;
          continue;
        }

        const date = parseDate(entry.date);
        const sourceLines = entry.lines.filter((l) => round2(l.debit) !== 0 || round2(l.credit) !== 0);
        const lines: CreateJournalEntryLineData[] = sourceLines.map((line) => ({
          accountId: accountIdByCode.get(line.accountCode.trim())!,
          debit: round2(line.debit),
          credit: round2(line.credit),
          description: line.description?.trim() || undefined,
        }));
        balanceRounding(lines);

        const data = {
          date,
          description: entry.description?.trim() || `Siigo ${entry.reference}`,
          type: SIIGO_IMPORT_TYPE,
          sourceType: SIIGO_IMPORT_SOURCE,
          sourceId: entry.reference,
          lines,
        };
        // Primero las reglas del comprobante: si falla no se crea ningun tercero suelto.
        await this.createJournalEntry.validate(data);
        for (let i = 0; i < sourceLines.length; i++) {
          Object.assign(lines[i]!, await this.thirdPartyFor(entry, sourceLines[i]!, index, input.dryRun, result, pendingThirdParties));
        }
        if (!input.dryRun) {
          const created = await this.journalRepo.create({ ...data, createdByUserId: ctx.userId });
          await this.journalRepo.updateStatus(created.id, "POSTED", new Date());
        }
        result.created += 1;
      } catch (err) {
        result.errors.push({ reference: entry.reference, message: err instanceof Error ? err.message : "No se pudo importar" });
      }
    }

    if (!input.dryRun && result.created > 0) {
      await this.audit.record({
        action: "SIIGO_ENTRIES_IMPORTED",
        entityType: "JournalEntry",
        entityId: SIIGO_IMPORT_SOURCE,
        description: `Importados ${result.created} comprobantes de Siigo (${result.alreadyImported} ya existian, ${result.customersCreated} clientes y ${result.suppliersCreated} proveedores nuevos)`,
      });
    }
    return result;
  }

  private async thirdPartyFor(
    entry: Entry,
    line: Entry["lines"][number],
    index: SiigoThirdPartyIndex,
    dryRun: boolean,
    result: ImportSiigoEntriesResult,
    pending: Set<string>
  ): Promise<{ thirdPartyType?: string; thirdPartyId?: string }> {
    const document = normalizeDocument(line.thirdPartyDocument);
    if (!document || document === index.companyDocument) return {};

    const employeeId = index.employees.get(document);
    if (employeeId) return { thirdPartyType: "Employee", thirdPartyId: employeeId };

    const role = roleFor(entry.reference, line.accountCode.trim());
    const byRole = role === "Customer" ? index.customers : index.suppliers;
    const existing = byRole.get(document);
    if (existing) return { thirdPartyType: role, thirdPartyId: existing };

    const pendingKey = `${role}:${document}`;
    if (!pending.has(pendingKey)) {
      pending.add(pendingKey);
      if (role === "Customer") result.customersCreated += 1;
      else result.suppliersCreated += 1;
    }
    if (dryRun) return {};

    const name = line.thirdPartyName?.trim() || document;
    const id = role === "Customer" ? await this.directory.createCustomer({ document, name }) : await this.directory.createSupplier({ document, name });
    byRole.set(document, id);
    return { thirdPartyType: role, thirdPartyId: id };
  }
}

/** "2026-01-24" -> mediodia UTC (7 a.m. en Colombia): cae en el mismo dia tanto si un reporte
 * corta por fecha UTC como por hora de Colombia. A medianoche UTC un comprobante del 1 de enero
 * quedaba el 31 de diciembre en los reportes que usan la hora de Colombia. */
function parseDate(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!, 12));
  if (Number.isNaN(date.getTime()) || date.getUTCDate() !== d) throw new Error(`Fecha invalida: ${value}`);
  return date;
}

/** Siigo guarda mas de 2 decimales: al redondear cada linea puede quedar un centavo de diferencia.
 * Se ajusta en la linea mas grande del lado que corresponda; si la diferencia es mayor, se deja que
 * la validacion de partida doble lo rechace. */
function balanceRounding(lines: CreateJournalEntryLineData[]): void {
  const debit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const credit = round2(lines.reduce((s, l) => s + l.credit, 0));
  const diff = round2(debit - credit);
  if (diff === 0 || Math.abs(diff) > MAX_ROUNDING_ADJUSTMENT) return;
  const side = diff > 0 ? "credit" : "debit";
  const target = lines.filter((l) => l[side] > 0).sort((a, b) => b[side] - a[side])[0];
  if (target) target[side] = round2(target[side] + Math.abs(diff));
}
