import { randomUUID } from "node:crypto";
import { round2 } from "@erp/shared-utils";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { AccountRecord, IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { IBankAccountRepository } from "../../domain/bank-account.repository";
import type { IBankTransactionRepository } from "../../domain/bank-transaction.repository";
import type { IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";
import { BANKS_ACCOUNT, type IBankLedgerResolver } from "../bank-ledger-accounts";
import type { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import type { PostJournalEntryUseCase } from "./post-journal-entry.use-case";

export const TRANSFER_SOURCE = "Transfer";
const CAJA = { code: "1105", name: "Caja general", type: "ASSET" as const };

/** Un lado del traslado: un banco del modulo Bancos, o una caja (subcuenta 1105xx; sin id = Caja general). */
export type TransferSide = { kind: "BANK"; bankAccountId: string } | { kind: "CASH"; ledgerAccountId?: string };

export interface RegisterTransferInput {
  from: TransferSide;
  to: TransferSide;
  amount: number;
  date: Date;
  description?: string;
  branchId?: string;
}

export interface TransferRecord {
  id: string;
  number: number;
  date: Date;
  description: string;
  amount: number;
  fromAccount: string;
  toAccount: string;
  status: string;
}

/**
 * Traslado de fondos entre caja y bancos (o entre dos bancos), como en Siigo: comprobante contable
 * debito destino / credito origen y, en cada banco involucrado, su movimiento (salida en el origen,
 * entrada en el destino) para que la conciliacion bancaria lo encuentre.
 */
export class RegisterTransferUseCase {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly bankRepo: IBankAccountRepository,
    private readonly bankLedger: IBankLedgerResolver,
    private readonly bankTransactionRepo: IBankTransactionRepository,
    private readonly journalRepo: Pick<IJournalEntryRepository, "list">,
    private readonly createEntry: CreateJournalEntryUseCase,
    private readonly postEntry: PostJournalEntryUseCase,
    private readonly audit: AuditService
  ) {}

  async execute(input: RegisterTransferInput): Promise<JournalEntryRecord> {
    const amount = round2(input.amount);
    if (!(amount > 0)) throw new ValidationError("El valor del traslado debe ser mayor a cero");
    const [from, to] = await Promise.all([this.resolve(input.from), this.resolve(input.to)]);
    if (from.ledger.id === to.ledger.id) throw new ValidationError("El origen y el destino del traslado deben ser cuentas distintas");

    const description = (input.description?.trim() || `Traslado de ${from.label} a ${to.label}`).slice(0, 250);
    const entry = await this.createEntry.execute({
      branchId: input.branchId,
      date: input.date,
      description,
      type: "TRANSFER",
      sourceType: TRANSFER_SOURCE,
      sourceId: randomUUID(),
      lines: [
        { accountId: to.ledger.id, debit: amount, credit: 0, description: `Entra a ${to.label}` },
        { accountId: from.ledger.id, debit: 0, credit: amount, description: `Sale de ${from.label}` },
      ],
    });
    const posted = await this.postEntry.execute(entry.id);

    // Movimientos en Bancos (DEBIT = salida, CREDIT = entrada), para conciliar contra el extracto.
    if (input.from.kind === "BANK") {
      await this.bankTransactionRepo.create({ bankAccountId: input.from.bankAccountId, date: input.date, description, amount, type: "DEBIT" });
    }
    if (input.to.kind === "BANK") {
      await this.bankTransactionRepo.create({ bankAccountId: input.to.bankAccountId, date: input.date, description, amount, type: "CREDIT" });
    }

    await this.audit.record({
      action: "FUNDS_TRANSFERRED",
      entityType: "JournalEntry",
      entityId: posted.id,
      description: `Traslado #${posted.number} de ${from.label} a ${to.label} por ${amount}`,
    });
    return posted;
  }

  /** Traslados registrados (comprobantes TRANSFER), el mas reciente primero. */
  async list(): Promise<TransferRecord[]> {
    const [entries, accounts] = await Promise.all([this.journalRepo.list({ type: "TRANSFER" }), this.accountRepo.list()]);
    const nameById = new Map(accounts.map((a) => [a.id, `${a.code} ${a.name}`]));
    return entries.map((e) => {
      const to = e.lines.find((l) => l.debit > 0);
      const from = e.lines.find((l) => l.credit > 0);
      return {
        id: e.id,
        number: e.number,
        date: e.date,
        description: e.description,
        amount: to?.debit ?? 0,
        fromAccount: from ? (nameById.get(from.accountId) ?? "") : "",
        toAccount: to ? (nameById.get(to.accountId) ?? "") : "",
        status: e.status,
      };
    });
  }

  private async resolve(side: TransferSide): Promise<{ ledger: AccountRecord; label: string }> {
    if (side.kind === "BANK") {
      const bank = await this.bankRepo.findByIdOrThrow(side.bankAccountId);
      const ledger = (await this.bankLedger.ledgerAccountFor(bank.id)) ?? (await this.accountRepo.resolvePostingAccount(BANKS_ACCOUNT));
      return { ledger, label: `${bank.bankName} ${bank.accountNumber.replace(/\D/g, "").slice(-4)}`.trim() };
    }
    if (side.ledgerAccountId) {
      const ledger = await this.accountRepo.findByIdOrThrow(side.ledgerAccountId);
      if (!ledger.code.startsWith("1105")) throw new ValidationError(`La cuenta ${ledger.code} no es una caja (1105)`);
      return { ledger, label: ledger.name };
    }
    const ledger = await this.accountRepo.resolvePostingAccount(CAJA);
    return { ledger, label: ledger.name };
  }
}
