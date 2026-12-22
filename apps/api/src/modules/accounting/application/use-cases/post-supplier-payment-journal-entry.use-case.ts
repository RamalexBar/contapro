import type { IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { IBankLedgerResolver } from "../bank-ledger-accounts";
import type { JournalEntryRecord } from "../../domain/journal-entry.repository";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { PostJournalEntryUseCase } from "./post-journal-entry.use-case";

const STANDARD_ACCOUNTS = {
  caja: { code: "1105", name: "Caja general", type: "ASSET" as const },
  bancos: { code: "1110", name: "Bancos", type: "ASSET" as const },
  proveedores: { code: "2205", name: "Proveedores nacionales", type: "LIABILITY" as const },
};

export interface SupplierPaymentJournalEntryInput {
  supplierPaymentId: string;
  branchId: string;
  date: Date;
  supplierName: string;
  amount: number;
  method: string;
  /** Banco elegido (modulo Bancos): se postea en su subcuenta 1110xx en vez de en Bancos/banco principal. */
  bankAccountId?: string;
  /** Cuenta del pasivo de la cuenta por pagar si no es la 2205 (compras importadas de Siigo: 229999). */
  payableAccountId?: string | null;
  /** Caja elegida (ej. 11051001 Cajas menores) para un pago en efectivo; sin ella, 1105 Caja general. */
  cashAccountId?: string;
}

/**
 * Contabiliza un abono a una cuenta por pagar: debito Proveedores nacionales (baja el pasivo),
 * credito Caja general (metodo CASH) o Bancos (cualquier otro metodo) -- misma idea que
 * PostSaleJournalEntryUseCase usa para clasificar el metodo de pago, simplificada a 2 cuentas
 * (un abono a proveedor no tiene el caso "clientes"/cuentas por cobrar que si aplica a ventas).
 */
export class PostSupplierPaymentJournalEntryUseCase {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly createEntry: CreateJournalEntryUseCase,
    private readonly postEntry: PostJournalEntryUseCase,
    private readonly bankLedger?: IBankLedgerResolver
  ) {}

  async execute(input: SupplierPaymentJournalEntryInput): Promise<JournalEntryRecord | null> {
    if (input.amount === 0) return null;

    const lines = await this.buildLines(input);
    const entry = await this.createEntry.execute({
      branchId: input.branchId,
      date: input.date,
      description: `Abono a proveedor ${input.supplierName}`,
      type: "SUPPLIER_PAYMENT",
      sourceType: "SupplierPayment",
      sourceId: input.supplierPaymentId,
      lines: lines.map(({ accountId, debit, credit, description }) => ({ accountId, debit, credit, description })),
    });

    return this.postEntry.execute(entry.id);
  }

  /** Renglones del abono sin guardarlo (los muestra «Ver contabilizacion» de una compra de contado). */
  async buildLines(
    input: Pick<SupplierPaymentJournalEntryInput, "amount" | "method" | "bankAccountId" | "payableAccountId" | "cashAccountId">
  ): Promise<Array<{ accountId: string; accountCode: string; accountName: string; debit: number; credit: number; description: string }>> {
    const accounts = await this.ensureAccounts();
    const payable = input.payableAccountId ? await this.accountRepo.findByIdOrThrow(input.payableAccountId) : accounts.proveedores;
    const isCash = input.method === "CASH";
    const cash = isCash && input.cashAccountId ? await this.accountRepo.findByIdOrThrow(input.cashAccountId) : accounts.caja;
    const bankAccount = (!isCash && input.bankAccountId && this.bankLedger ? await this.bankLedger.ledgerAccountFor(input.bankAccountId) : null) ?? accounts.bancos;

    const line = (account: { id: string; code: string; name: string }, debit: number, credit: number, description: string) => ({
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      debit,
      credit,
      description,
    });
    return [
      line(payable, input.amount, 0, "Abono a proveedor"),
      line(cash, 0, isCash ? input.amount : 0, "Efectivo"),
      line(bankAccount, 0, isCash ? 0 : input.amount, "Bancos"),
    ].filter((l) => l.debit > 0 || l.credit > 0);
  }

  private async ensureAccounts() {
    const entries = await Promise.all(
      Object.entries(STANDARD_ACCOUNTS).map(async ([key, def]) => {
        const account = await this.accountRepo.resolvePostingAccount(def);
        return [key, account] as const;
      })
    );
    return Object.fromEntries(entries) as Record<keyof typeof STANDARD_ACCOUNTS, Awaited<ReturnType<IChartOfAccountsRepository["resolvePostingAccount"]>>>;
  }
}
