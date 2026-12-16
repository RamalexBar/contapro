import type { AuditService } from "../../../audit/application/audit.service";
import type { BankAccountRecord, CreateBankAccountData, IBankAccountRepository } from "../../domain/bank-account.repository";

/** Lo que usa de BankLedgerAccounts (ver application/bank-ledger-accounts.ts). */
export interface IBankLedgerLinker {
  link(bankAccountId: string, ledgerAccountId?: string): Promise<unknown>;
  assertLinkable(ledgerAccountId: string): Promise<unknown>;
}

/**
 * Crea la cuenta bancaria y la amarra de una vez a su subcuenta del PUC (1110xx): la que el
 * usuario eligio, o una nueva con el nombre del banco -- asi sus movimientos nunca quedan en
 * 1110 Bancos para reclasificar a mano.
 */
export class CreateBankAccountUseCase {
  constructor(
    private readonly repo: IBankAccountRepository,
    private readonly audit: AuditService,
    private readonly ledgerLinker?: IBankLedgerLinker
  ) {}

  async execute(data: CreateBankAccountData & { ledgerAccountId?: string }): Promise<BankAccountRecord> {
    if (this.ledgerLinker && data.ledgerAccountId) await this.ledgerLinker.assertLinkable(data.ledgerAccountId);
    const account = await this.repo.create({ bankName: data.bankName, accountNumber: data.accountNumber, accountType: data.accountType });

    await this.audit.record({
      action: "BANK_ACCOUNT_CREATED",
      entityType: "BankAccount",
      entityId: account.id,
      description: `Cuenta bancaria creada: ${account.bankName} ${account.accountNumber}`,
    });

    if (!this.ledgerLinker) return account;
    await this.ledgerLinker.link(account.id, data.ledgerAccountId);
    return this.repo.findByIdOrThrow(account.id);
  }
}
