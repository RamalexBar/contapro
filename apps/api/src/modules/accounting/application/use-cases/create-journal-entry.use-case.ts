import { accountingDay, round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ConflictError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { ICostCenterRepository } from "../../domain/cost-center.repository";
import type { IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { CreateJournalEntryData, IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";

export type CreateJournalEntryInput = Omit<CreateJournalEntryData, "createdByUserId">;

/**
 * Un comprobante manual siempre nace en DRAFT; se publica aparte con PostJournalEntryUseCase.
 * Punto unico de creacion de comprobantes (manuales Y automaticos desde venta/compra/nomina/abono/
 * ajuste de caja, ver accounting.container.ts) -- por eso el bloqueo de periodo cerrado vive aqui
 * y no en cada Post*JournalEntryUseCase por separado.
 */
export class CreateJournalEntryUseCase {
  constructor(
    private readonly journalRepo: IJournalEntryRepository,
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly periodRepo: IFinancialPeriodRepository,
    private readonly costCenterRepo: ICostCenterRepository,
    private readonly audit: AuditService
  ) {}

  /**
   * Reglas de un comprobante (periodo abierto, partida doble, cuentas activas, centro de costo).
   * Publica para que CorrectJournalEntryUseCase valide igual sin duplicar. `enforceDirectEntries`
   * aplica la regla de cuentas auxiliares tambien a un asiento automatico que el contador corrige,
   * salvo las cuentas que el asiento original ya traia (`allowGroupAccountIds`).
   */
  async validate(
    input: CreateJournalEntryInput,
    opts: { enforceDirectEntries?: boolean; allowGroupAccountIds?: Set<string> } = {}
  ): Promise<void> {
    const enforceDirectEntries = input.type === "MANUAL" || opts.enforceDirectEntries === true;
    if (input.lines.length < 2) {
      throw new ValidationError("Un comprobante necesita al menos dos movimientos");
    }

    const closedPeriod = await this.periodRepo.findClosed(input.date.getUTCFullYear(), input.date.getUTCMonth() + 1);
    if (closedPeriod) {
      throw new ConflictError(
        `El periodo contable ${closedPeriod.month}/${closedPeriod.year} esta cerrado, no se pueden crear comprobantes con fecha dentro de ese periodo`
      );
    }

    const totalDebit = round2(input.lines.reduce((sum, l) => sum + l.debit, 0));
    const totalCredit = round2(input.lines.reduce((sum, l) => sum + l.credit, 0));
    if (totalDebit !== totalCredit) {
      throw new ValidationError(`El comprobante no cuadra: debitos ${totalDebit} vs creditos ${totalCredit}`);
    }
    if (totalDebit === 0) {
      throw new ValidationError("El comprobante no puede tener movimientos en cero");
    }

    for (const line of input.lines) {
      const account = await this.accountRepo.findByIdOrThrow(line.accountId);
      // La regla "solo cuentas auxiliares admiten movimiento" protege al usuario de postear a
      // mano en una cuenta de agrupacion (ver CreateAccountUseCase) -- no aplica a comprobantes
      // automaticos (type !== MANUAL): esos ya resuelven la cuenta correcta ellos mismos via
      // IChartOfAccountsRepository.resolvePostingAccount, incluido el caso ambiguo (mas de una
      // subcuenta hija) donde ese metodo deliberadamente devuelve una cuenta que ya no acepta
      // movimientos manuales pero que el motor si puede seguir usando.
      if (enforceDirectEntries && !account.acceptsEntries && !opts.allowGroupAccountIds?.has(account.id)) {
        throw new ValidationError(`La cuenta ${account.code} ${account.name} no acepta movimientos directos`);
      }
      if (!account.isActive) {
        throw new ValidationError(`La cuenta ${account.code} ${account.name} esta inactiva, actívala en el Plan de cuentas`);
      }
      if (line.debit > 0 && line.credit > 0) {
        throw new ValidationError("Cada movimiento debe ser debito O credito, no ambos");
      }
    }

    if (input.costCenterId) {
      const costCenter = await this.costCenterRepo.findByIdOrThrow(input.costCenterId);
      if (!costCenter.isActive) {
        throw new ValidationError(`El centro de costo ${costCenter.code} ${costCenter.name} esta inactivo`);
      }
    }
  }

  async execute(rawInput: CreateJournalEntryInput): Promise<JournalEntryRecord> {
    // Todo comprobante queda en su dia contable (mediodia UTC): ver accountingDay.
    const input = { ...rawInput, date: accountingDay(rawInput.date) };
    await this.validate(input);

    const ctx = getTenantContext();
    const entry = await this.journalRepo.create({ ...input, createdByUserId: ctx.userId });

    await this.audit.record({
      action: "JOURNAL_ENTRY_CREATED",
      entityType: "JournalEntry",
      entityId: entry.id,
      description: `Comprobante #${entry.number} creado: ${entry.description}`,
    });

    return entry;
  }
}
