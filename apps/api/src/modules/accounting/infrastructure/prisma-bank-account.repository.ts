import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type { BankAccountRecord, CreateBankAccountData, IBankAccountRepository } from "../domain/bank-account.repository";

type BankRow = { id: string; bankName: string; accountNumber: string; accountType: string; currentBalance: unknown; ledgerAccountId: string | null };

/** BankAccount no tiene relacion Prisma con ChartOfAccounts (solo el id), asi que la subcuenta se lee aparte. */
async function toRecords(rows: BankRow[]): Promise<BankAccountRecord[]> {
  const ids = rows.map((r) => r.ledgerAccountId).filter((id): id is string => !!id);
  const ledgers = ids.length ? await prisma.chartOfAccounts.findMany({ where: { id: { in: ids } } }) : [];
  const byId = new Map(ledgers.map((l) => [l.id, l]));
  return rows.map((row) => {
    const ledger = row.ledgerAccountId ? byId.get(row.ledgerAccountId) : undefined;
    return {
      id: row.id,
      bankName: row.bankName,
      accountNumber: row.accountNumber,
      accountType: row.accountType,
      currentBalance: Number(row.currentBalance),
      ledgerAccountId: ledger?.id ?? null,
      ledgerAccountCode: ledger?.code ?? null,
      ledgerAccountName: ledger?.name ?? null,
      isPrimary: ledger?.isDefaultPosting ?? false,
    };
  });
}

export class PrismaBankAccountRepository implements IBankAccountRepository {
  async create(data: CreateBankAccountData): Promise<BankAccountRecord> {
    const companyId = getTenantContext().companyId;
    const row = await prisma.bankAccount.create({
      data: { companyId, bankName: data.bankName, accountNumber: data.accountNumber, accountType: data.accountType },
    });
    return (await toRecords([row]))[0]!;
  }

  async list(): Promise<BankAccountRecord[]> {
    const rows = await prisma.bankAccount.findMany({ orderBy: { bankName: "asc" } });
    return toRecords(rows);
  }

  async findByIdOrThrow(id: string): Promise<BankAccountRecord> {
    const row = await prisma.bankAccount.findFirst({ where: { id } });
    if (!row) throw new NotFoundError("BankAccount", id);
    return (await toRecords([row]))[0]!;
  }

  async setLedgerAccount(id: string, ledgerAccountId: string): Promise<void> {
    await this.findByIdOrThrow(id);
    await prisma.bankAccount.updateMany({ where: { id }, data: { ledgerAccountId } });
  }
}
