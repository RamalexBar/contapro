import { ConflictError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";

/** Cadenas mas largas que esto serian un ciclo por datos corruptos, no correcciones reales. */
const MAX_CORRECTION_CHAIN = 50;

/**
 * Sigue la cadena de "Corregir asiento" hasta la version vigente: compras, gastos, facturas, etc.
 * guardan el journalEntryId del comprobante ORIGINAL, que tras corregirse queda VOID con
 * correctedByEntryId -> el corregido.
 */
export async function resolveCurrentEntry(repo: IJournalEntryRepository, id: string): Promise<JournalEntryRecord> {
  let entry = await repo.findByIdOrThrow(id);
  for (let i = 0; i < MAX_CORRECTION_CHAIN && entry.status === "VOID" && entry.correctedByEntryId; i++) {
    entry = await repo.findByIdOrThrow(entry.correctedByEntryId);
  }
  return entry;
}

export class VoidJournalEntryUseCase {
  constructor(
    private readonly repo: IJournalEntryRepository,
    private readonly audit: AuditService,
    private readonly periodRepo?: IFinancialPeriodRepository
  ) {}

  /**
   * `enforceClosedPeriod` lo activa el Libro Diario (anulacion a mano). Los flujos de otros modulos
   * (cancelar compra/gasto) lo dejan apagado para no quedar a medio cancelar: ellos ya cambiaron su
   * propio estado antes de llegar aqui.
   */
  async execute(id: string, opts: { enforceClosedPeriod?: boolean } = {}): Promise<JournalEntryRecord> {
    const entry = await resolveCurrentEntry(this.repo, id);
    if (entry.status === "VOID") {
      throw new ValidationError("Este comprobante ya esta anulado");
    }

    if (opts.enforceClosedPeriod && this.periodRepo) {
      const closed = await this.periodRepo.findClosed(entry.date.getUTCFullYear(), entry.date.getUTCMonth() + 1);
      if (closed) {
        throw new ConflictError(
          `El periodo contable ${closed.month}/${closed.year} esta cerrado, no se pueden anular comprobantes de ese periodo`
        );
      }
    }

    const updated = await this.repo.updateStatus(entry.id, "VOID");

    await this.audit.record({
      action: "JOURNAL_ENTRY_VOIDED",
      entityType: "JournalEntry",
      entityId: entry.id,
      description: `Comprobante #${entry.number} anulado`,
    });

    return updated;
  }
}
