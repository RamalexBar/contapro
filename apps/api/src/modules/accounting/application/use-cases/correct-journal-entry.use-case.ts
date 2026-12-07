import { round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ConflictError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { CreateJournalEntryLineData, IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";
import type { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";

export interface CorrectJournalEntryInput {
  /** Solo se respeta en comprobantes manuales; un asiento automatico conserva la fecha del documento. */
  date?: Date;
  description: string;
  costCenterId?: string;
  lines: CreateJournalEntryLineData[];
  /** Por que se corrige; queda en la auditoria. */
  reason: string;
}

function totalDebit(lines: { debit: number }[]): number {
  return round2(lines.reduce((sum, l) => sum + l.debit, 0));
}

function sameLines(a: CreateJournalEntryLineData[], b: CreateJournalEntryLineData[]): boolean {
  const key = (l: CreateJournalEntryLineData) => `${l.accountId}|${round2(l.debit)}|${round2(l.credit)}|${l.description ?? ""}`;
  const ka = a.map(key).sort();
  const kb = b.map(key).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i]);
}

/**
 * "Corregir asiento": un comprobante contabilizado no se sobrescribe. Se anula y en su lugar queda
 * uno nuevo, ya contabilizado, con la correccion (correctsEntryId / correctedByEntryId), todo en una
 * transaccion. El nuevo conserva tipo, sucursal y documento origen (sourceType/sourceId), asi el
 * tercero, la cancelacion de la compra/gasto y los reportes siguen funcionando.
 *
 * Asientos automaticos (venta, compra, nomina...): se pueden cambiar cuentas y descripciones, pero
 * no el valor total ni la fecha -- eso se corrige en el documento (nota credito, etc.), si no la
 * contabilidad deja de cuadrar con la factura.
 */
export class CorrectJournalEntryUseCase {
  constructor(
    private readonly repo: IJournalEntryRepository,
    private readonly periodRepo: IFinancialPeriodRepository,
    private readonly createEntry: CreateJournalEntryUseCase,
    private readonly audit: AuditService
  ) {}

  async execute(id: string, input: CorrectJournalEntryInput): Promise<JournalEntryRecord> {
    const original = await this.repo.findByIdOrThrow(id);
    if (original.status === "VOID" && original.correctedByEntryId) {
      const correction = await this.repo.findByIdOrThrow(original.correctedByEntryId);
      throw new ValidationError(`Este comprobante ya fue corregido con el #${correction.number}; corrija ese`);
    }
    if (original.status !== "POSTED") {
      throw new ValidationError("Solo se puede corregir un comprobante contabilizado");
    }
    if (input.reason.trim().length < 3) {
      throw new ValidationError("Escriba el motivo de la correccion");
    }

    const closed = await this.periodRepo.findClosed(original.date.getUTCFullYear(), original.date.getUTCMonth() + 1);
    if (closed) {
      throw new ConflictError(
        `El periodo contable ${closed.month}/${closed.year} esta cerrado, no se pueden corregir comprobantes de ese periodo`
      );
    }

    const isManual = original.type === "MANUAL";
    const lines = input.lines.map((l) => ({
      accountId: l.accountId,
      debit: round2(l.debit),
      credit: round2(l.credit),
      description: l.description?.trim() || undefined,
    }));
    if (!isManual && totalDebit(lines) !== totalDebit(original.lines)) {
      throw new ValidationError(
        `En un asiento automatico no se puede cambiar el valor total (${totalDebit(original.lines)}). ` +
          "Si el valor esta mal, corrija el documento (por ejemplo con una nota credito)."
      );
    }

    const date = isManual && input.date ? input.date : original.date;
    const description = input.description.trim();
    const costCenterId = input.costCenterId || undefined;
    const originalLines = original.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      description: l.description ?? undefined,
    }));
    if (
      sameLines(lines, originalLines) &&
      description === original.description &&
      date.getTime() === original.date.getTime() &&
      (costCenterId ?? null) === original.costCenterId
    ) {
      throw new ValidationError("No cambio nada en el comprobante");
    }

    const data = {
      branchId: original.branchId ?? undefined,
      date,
      description,
      type: original.type,
      sourceType: original.sourceType ?? undefined,
      sourceId: original.sourceId ?? undefined,
      costCenterId,
      lines,
    };
    await this.createEntry.validate(data, {
      enforceDirectEntries: true,
      allowGroupAccountIds: new Set(original.lines.map((l) => l.accountId)),
    });

    const corrected = await this.repo.createCorrection(original.id, {
      ...data,
      createdByUserId: getTenantContext().userId,
    });

    await this.audit.record({
      action: "JOURNAL_ENTRY_CORRECTED",
      entityType: "JournalEntry",
      entityId: corrected.id,
      description: `Comprobante #${original.number} corregido con el #${corrected.number}: ${input.reason.trim()}`,
      metadata: { originalId: original.id, originalNumber: original.number, reason: input.reason.trim() },
    });

    return corrected;
  }
}
