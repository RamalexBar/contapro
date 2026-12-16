import { ValidationError } from "../../../shared/errors/app-error";
import type { AuditService } from "../../audit/application/audit.service";
import type { IBankAccountRepository } from "../domain/bank-account.repository";
import type { AccountRecord, IChartOfAccountsRepository, IDefaultPostingAccountWriter } from "../domain/chart-of-accounts.repository";
import type { CreateAccountUseCase } from "./use-cases/create-account.use-case";

export const BANKS_ACCOUNT = { code: "1110", name: "Bancos", type: "ASSET" as const };

/** Lo que necesitan los Post*JournalEntryUseCase para postear en la subcuenta del banco elegido. */
export interface IBankLedgerResolver {
  /** Subcuenta del PUC amarrada a ese banco, o null si el banco todavia no tiene una (se usa Bancos). */
  ledgerAccountFor(bankAccountId: string): Promise<AccountRecord | null>;
}

/** Proximo codigo libre de subcuenta bajo 1110, de 5 en 5 como el PUC (111005, 111010, ...). */
export function nextBankSubaccountCode(existingCodes: string[]): string {
  const taken = new Set(existingCodes);
  for (let n = 5; n <= 95; n += 5) {
    const code = `1110${String(n).padStart(2, "0")}`;
    if (!taken.has(code)) return code;
  }
  for (let n = 1; n <= 99; n++) {
    const code = `1110${String(n).padStart(2, "0")}`;
    if (!taken.has(code)) return code;
  }
  throw new ValidationError("No quedan codigos libres de subcuenta bajo 1110 Bancos");
}

/**
 * Amarra cada cuenta del modulo Bancos a su subcuenta del PUC (1110xx), para que todo lo que
 * Contapro contabiliza solo (cobros, pagos a proveedores, gastos...) caiga en el banco real y no
 * quede nada en 1110 para mover a mano:
 * - al crear un banco se le crea su subcuenta (o se usa una 1110xx que ya exista);
 * - uno es el "banco principal": ahi va lo automatico que no elige banco (ventas con tarjeta,
 *   pago del 350, comisiones...), via isDefaultPosting + resolvePostingAccount;
 * - en cobros, pagos a proveedores y gastos el usuario elige el banco (ledgerAccountFor).
 */
export class BankLedgerAccounts implements IBankLedgerResolver {
  constructor(
    private readonly bankRepo: IBankAccountRepository,
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly defaultWriter: IDefaultPostingAccountWriter,
    private readonly createAccount: CreateAccountUseCase,
    private readonly audit: AuditService
  ) {}

  async ledgerAccountFor(bankAccountId: string): Promise<AccountRecord | null> {
    const bank = await this.bankRepo.findByIdOrThrow(bankAccountId);
    if (!bank.ledgerAccountId) return null;
    return this.accountRepo.findByIdOrThrow(bank.ledgerAccountId);
  }

  /** Vincula el banco a una subcuenta 1110xx existente, o le crea una nueva si no se indica. */
  async link(bankAccountId: string, ledgerAccountId?: string): Promise<AccountRecord> {
    const bank = await this.bankRepo.findByIdOrThrow(bankAccountId);
    const parent = await this.accountRepo.upsertByCode(BANKS_ACCOUNT);
    const all = await this.accountRepo.list();

    let ledger: AccountRecord;
    if (ledgerAccountId) {
      ledger = await this.assertLinkable(ledgerAccountId, bank.id);
    } else {
      const childCodes = all.filter((a) => a.parentId === parent.id).map((a) => a.code);
      const last4 = bank.accountNumber.replace(/\D/g, "").slice(-4);
      const type = bank.accountType === "CORRIENTE" ? "corriente" : "ahorros";
      ledger = await this.createAccount.execute({
        code: nextBankSubaccountCode(childCodes),
        name: `${bank.bankName} ${type}${last4 ? ` ${last4}` : ""}`.slice(0, 120),
        type: "ASSET",
        parentId: parent.id,
      });
    }

    await this.bankRepo.setLedgerAccount(bank.id, ledger.id);
    await this.ensureSomeDefault(parent.id);

    await this.audit.record({
      action: "BANK_ACCOUNT_LEDGER_LINKED",
      entityType: "BankAccount",
      entityId: bank.id,
      description: `${bank.bankName} ${bank.accountNumber} amarrado a la cuenta ${ledger.code} ${ledger.name}`,
    });
    return ledger;
  }

  /** Valida que la cuenta sea una subcuenta de 1110 libre (sin otro banco) -- antes de crear nada. */
  async assertLinkable(ledgerAccountId: string, exceptBankId?: string): Promise<AccountRecord> {
    const ledger = await this.accountRepo.findByIdOrThrow(ledgerAccountId);
    if (!ledger.code.startsWith(BANKS_ACCOUNT.code) || ledger.code.length <= BANKS_ACCOUNT.code.length) {
      throw new ValidationError(`La cuenta ${ledger.code} no es una subcuenta de 1110 Bancos`);
    }
    const usedBy = (await this.bankRepo.list()).find((b) => b.ledgerAccountId === ledger.id && b.id !== exceptBankId);
    if (usedBy) throw new ValidationError(`La cuenta ${ledger.code} ya esta amarrada a ${usedBy.bankName} ${usedBy.accountNumber}`);
    return ledger;
  }

  /** Marca el banco como principal: ahi caen los movimientos automaticos que no eligen banco. */
  async setPrimary(bankAccountId: string): Promise<void> {
    const bank = await this.bankRepo.findByIdOrThrow(bankAccountId);
    if (!bank.ledgerAccountId) throw new ValidationError("Primero amarre este banco a su subcuenta contable");
    await this.defaultWriter.setDefaultPosting(bank.ledgerAccountId);
    await this.audit.record({
      action: "BANK_ACCOUNT_PRIMARY_SET",
      entityType: "BankAccount",
      entityId: bank.id,
      description: `${bank.bankName} ${bank.accountNumber} quedo como banco principal`,
    });
  }

  /**
   * Si 1110 tiene varias subcuentas y ninguna es la predeterminada, marca la de codigo mas bajo --
   * la que ya existia antes (los codigos nuevos son los siguientes libres), asi lo automatico
   * sigue cayendo donde caia hasta que el usuario elija otro banco principal.
   */
  private async ensureSomeDefault(parentId: string): Promise<void> {
    const children = (await this.accountRepo.list())
      .filter((a) => a.parentId === parentId && a.isActive)
      .sort((a, b) => a.code.localeCompare(b.code));
    if (children.length === 0 || children.some((c) => c.isDefaultPosting)) return;
    await this.defaultWriter.setDefaultPosting(children[0]!.id);
  }
}
