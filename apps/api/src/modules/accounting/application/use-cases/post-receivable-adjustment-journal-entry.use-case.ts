import type { IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { JournalEntryRecord } from "../../domain/journal-entry.repository";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { PostJournalEntryUseCase } from "./post-journal-entry.use-case";

export type ReceivableAdjustmentReason = "DISCOUNT" | "ROUNDING" | "WRITE_OFF";

/** Cuenta de gasto por defecto de cada motivo (se puede cambiar por otra en el ajuste). No validado con contador. */
export const RECEIVABLE_ADJUSTMENT_ACCOUNTS: Record<
  ReceivableAdjustmentReason,
  { code: string; name: string; parent: { code: string; name: string }; label: string }
> = {
  DISCOUNT: { code: "530535", name: "Descuentos comerciales condicionados", parent: { code: "5305", name: "Financieros" }, label: "Descuento por pronto pago" },
  ROUNDING: { code: "539595", name: "Gastos diversos - otros", parent: { code: "5395", name: "Gastos diversos" }, label: "Diferencia menor / ajuste al peso" },
  WRITE_OFF: { code: "519910", name: "Provisiones - deudores", parent: { code: "5199", name: "Provisiones" }, label: "Castigo de cartera (incobrable)" },
};

const CLIENTES = { code: "1305", name: "Clientes (cuentas por cobrar)", type: "ASSET" as const };

export interface ReceivableAdjustmentJournalEntryInput {
  /** El ajuste se guarda como un abono con method ADJUSTMENT: mismo sourceType que un cobro, asi el tercero se resuelve igual. */
  accountReceivablePaymentId: string;
  branchId: string;
  date: Date;
  customerName: string;
  documentLabel: string;
  amount: number;
  reason: ReceivableAdjustmentReason;
  /** Otra cuenta en vez de la del motivo (ej. 1399 si la empresa lleva provision de cartera). */
  accountId?: string;
  note?: string;
}

/** Ajuste de cartera: debito a la cuenta del motivo, credito Clientes (baja el saldo sin entrar plata). */
export class PostReceivableAdjustmentJournalEntryUseCase {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly createEntry: CreateJournalEntryUseCase,
    private readonly postEntry: PostJournalEntryUseCase
  ) {}

  async execute(input: ReceivableAdjustmentJournalEntryInput): Promise<JournalEntryRecord | null> {
    if (input.amount === 0) return null;
    const def = RECEIVABLE_ADJUSTMENT_ACCOUNTS[input.reason];
    const [clientes, debitAccount] = await Promise.all([
      this.accountRepo.resolvePostingAccount(CLIENTES),
      input.accountId ? this.accountRepo.findByIdOrThrow(input.accountId) : this.ensureReasonAccount(def),
    ]);
    const entry = await this.createEntry.execute({
      branchId: input.branchId,
      date: input.date,
      description: `Ajuste de cartera ${input.documentLabel} - ${input.customerName}: ${def.label}${input.note ? ` (${input.note})` : ""}`.slice(0, 250),
      type: "RECEIVABLE_ADJUSTMENT",
      sourceType: "AccountReceivablePayment",
      sourceId: input.accountReceivablePaymentId,
      lines: [
        { accountId: debitAccount.id, debit: input.amount, credit: 0, description: def.label },
        { accountId: clientes.id, debit: 0, credit: input.amount, description: "Ajuste de cartera" },
      ],
    });
    return this.postEntry.execute(entry.id);
  }

  /** La subcuenta del motivo, creada bajo su cuenta (5305/5395/5199) la primera vez que se usa. */
  private async ensureReasonAccount(def: (typeof RECEIVABLE_ADJUSTMENT_ACCOUNTS)[ReceivableAdjustmentReason]) {
    const existing = await this.accountRepo.findByCode(def.code);
    if (existing) return this.accountRepo.upsertByCode({ code: def.code, name: def.name, type: "EXPENSE" });
    const parent = await this.accountRepo.upsertByCode({ ...def.parent, type: "EXPENSE" });
    return this.accountRepo.create({ code: def.code, name: def.name, type: "EXPENSE", parentId: parent.id });
  }
}
