import { ANNUAL_CLOSING_SOURCE } from "./use-cases/annual-closing.use-case";
import { round2, startOfDayInBogota } from "@erp/shared-utils";
import type { IChartOfAccountsRepository } from "../domain/chart-of-accounts.repository";
import type { IJournalEntryRepository, PostedLineAggregate } from "../domain/journal-entry.repository";
import type { IBankTransactionRepository } from "../domain/bank-transaction.repository";
import type { ICashSessionRepository } from "../../cash/cash-session/domain/cash-session.repository";
import { THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES, thirdPartyKeyOf, type IThirdPartyResolver } from "../domain/third-party-resolver";
import { buildTrialBalanceByThirdParty, type TrialBalanceByThirdParty } from "./trial-balance-by-third-party";

export interface AccountBalance {
  accountId: string;
  code: string;
  name: string;
  balance: number;
  /** Presente solo cuando getBalanceSheet se pide con byThirdParty:true para una cuenta de
   * THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES -- una fila por cliente/proveedor en vez del total
   * agregado de la cuenta. "Sin tercero identificado" agrupa las lineas cuyo sourceType/sourceId
   * no resolvio a ningun cliente/proveedor (ej. venta de consumidor final). */
  thirdPartyName?: string;
}

export interface BalanceSheet {
  asOf: string;
  assets: AccountBalance[];
  totalAssets: number;
  liabilities: AccountBalance[];
  totalLiabilities: number;
  equity: AccountBalance[];
  totalEquity: number;
  /** Ingresos menos costos y gastos sin cerrar, de todos los años (= currentYearIncome + priorYearsIncome). */
  netIncome: number;
  /** Utilidad del ejercicio: del 1 de enero del año del corte hasta el corte. */
  currentYearIncome: number;
  /** Resultados de años anteriores que no tienen comprobante de cierre anual. */
  priorYearsIncome: number;
}

export interface IncomeStatement {
  from: string;
  to: string;
  income: AccountBalance[];
  totalIncome: number;
  expenses: AccountBalance[];
  totalExpenses: number;
  netIncome: number;
}

export interface LedgerEntry {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string | null;
  debit: number;
  credit: number;
  runningBalance: number;
}

export interface CashFlowLine {
  type: string;
  total: number;
}

export interface CashFlowReport {
  from: string;
  to: string;
  cash: CashFlowLine[];
  totalCashIn: number;
  totalCashOut: number;
  netCash: number;
  bank: CashFlowLine[];
  totalBankIn: number;
  totalBankOut: number;
  netBank: number;
  netCashFlow: number;
}

const CASH_INFLOW_TYPES = new Set(["SALE_IN", "INCOME", "DEPOSIT"]);
const BANK_INFLOW_TYPE = "CREDIT";

/**
 * Balance General y Estado de Resultados derivados del libro mayor (JournalEntryLine de
 * comprobantes POSTED), agrupados por tipo de cuenta (AccountType). El Balance General incluye
 * la utilidad del ejercicio (ingresos - gastos del periodo hasta la fecha de corte) dentro del
 * patrimonio, ya que el modulo no maneja cierre contable formal de periodos todavia.
 */
export class AccountingReportsService {
  constructor(
    private readonly journalRepo: IJournalEntryRepository,
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly cashSessionRepo: ICashSessionRepository,
    private readonly bankTransactionRepo: IBankTransactionRepository,
    private readonly thirdPartyResolver: IThirdPartyResolver
  ) {}

  /** byThirdParty (nuevo, a pedido del usuario): en vez de un solo total por cuenta, las cuentas
   * de THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES (Clientes/Proveedores) se desglosan en una fila por
   * tercero -- ver third-party-resolver.ts para por que solo esas dos cuentas. */
  async getBalanceSheet(asOf: Date, options: { byThirdParty?: boolean; branchId?: string } = {}): Promise<BalanceSheet> {
    const accounts = await this.accountRepo.list();
    const accountById = new Map(accounts.map((a) => [a.id, a]));
    const lines = await this.journalRepo.listPostedLines({ to: asOf, branchId: options.branchId });
    const isBreakdownAccount = (accountId: string) => {
      const account = accountById.get(accountId);
      return !!account && THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES.has(account.code);
    };

    const aggregateLines = options.byThirdParty ? lines.filter((l) => !isBreakdownAccount(l.accountId)) : lines;
    const byAccount = this.aggregateByAccount(aggregateLines);

    const assets: AccountBalance[] = [];
    const liabilities: AccountBalance[] = [];
    const equity: AccountBalance[] = [];
    let totalIncome = 0;
    let totalExpense = 0;
    // Utilidad del año del corte, separada de lo que quedo sin cerrar de años anteriores (ej. historia
    // importada de Siigo, que nunca cerro): asi el balance muestra la utilidad de cada año.
    const cutYear = asOf.toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 4);
    const yearStart = startOfDayInBogota(`${cutYear}-01-01`);
    const currentYear = this.aggregateByAccount(lines.filter((l) => l.date >= yearStart));
    let currentYearIncome = 0;

    for (const account of accounts) {
      if (options.byThirdParty && THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES.has(account.code)) continue;
      const agg = byAccount.get(account.id);
      if (!agg) continue;

      if (account.type === "ASSET") {
        this.pushIfNonZero(assets, account, round2(agg.debit - agg.credit));
      } else if (account.type === "LIABILITY") {
        this.pushIfNonZero(liabilities, account, round2(agg.credit - agg.debit));
      } else if (account.type === "EQUITY") {
        this.pushIfNonZero(equity, account, round2(agg.credit - agg.debit));
      } else if (account.type === "INCOME") {
        totalIncome += agg.credit - agg.debit;
        const cur = currentYear.get(account.id);
        if (cur) currentYearIncome += cur.credit - cur.debit;
      } else if (account.type === "EXPENSE") {
        totalExpense += agg.debit - agg.credit;
        const cur = currentYear.get(account.id);
        if (cur) currentYearIncome -= cur.debit - cur.credit;
      }
    }

    if (options.byThirdParty) {
      const breakdownLines = lines.filter((l) => isBreakdownAccount(l.accountId));
      const thirdPartyByKey = await this.thirdPartyResolver.resolveForLines(breakdownLines);
      for (const account of accounts) {
        if (!THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES.has(account.code)) continue;
        const rows = this.aggregateByThirdParty(
          breakdownLines.filter((l) => l.accountId === account.id),
          thirdPartyByKey,
          account
        );
        (account.type === "ASSET" ? assets : liabilities).push(...rows);
      }
    }

    const netIncome = round2(totalIncome - totalExpense);
    return {
      asOf: asOf.toISOString(),
      assets,
      totalAssets: round2(assets.reduce((sum, a) => sum + a.balance, 0)),
      liabilities,
      totalLiabilities: round2(liabilities.reduce((sum, a) => sum + a.balance, 0)),
      equity,
      totalEquity: round2(equity.reduce((sum, a) => sum + a.balance, 0) + netIncome),
      netIncome,
      currentYearIncome: round2(currentYearIncome),
      priorYearsIncome: round2(netIncome - round2(currentYearIncome)),
    };
  }

  private aggregateByThirdParty(
    lines: PostedLineAggregate[],
    thirdPartyByKey: Map<string, { id: string; name: string }>,
    account: { id: string; code: string; name: string; type: string }
  ): AccountBalance[] {
    const isAsset = account.type === "ASSET";
    const byThirdPartyId = new Map<string, { debit: number; credit: number; name: string }>();
    let unidentifiedDebit = 0;
    let unidentifiedCredit = 0;

    for (const line of lines) {
      const key = thirdPartyKeyOf(line);
      const thirdParty = key ? thirdPartyByKey.get(key) : undefined;
      if (thirdParty) {
        const agg = byThirdPartyId.get(thirdParty.id) ?? { debit: 0, credit: 0, name: thirdParty.name };
        agg.debit += line.debit;
        agg.credit += line.credit;
        byThirdPartyId.set(thirdParty.id, agg);
      } else {
        unidentifiedDebit += line.debit;
        unidentifiedCredit += line.credit;
      }
    }

    const rows: AccountBalance[] = [];
    for (const agg of byThirdPartyId.values()) {
      const balance = round2(isAsset ? agg.debit - agg.credit : agg.credit - agg.debit);
      if (balance !== 0) {
        rows.push({ accountId: account.id, code: account.code, name: account.name, balance, thirdPartyName: agg.name });
      }
    }
    const unidentifiedBalance = round2(isAsset ? unidentifiedDebit - unidentifiedCredit : unidentifiedCredit - unidentifiedDebit);
    if (unidentifiedBalance !== 0) {
      rows.push({
        accountId: account.id,
        code: account.code,
        name: account.name,
        balance: unidentifiedBalance,
        thirdPartyName: "Sin tercero identificado",
      });
    }
    return rows.sort((a, b) => (a.thirdPartyName ?? "").localeCompare(b.thirdPartyName ?? ""));
  }

  /** Balance de prueba por tercero (todas las cuentas del PUC con saldo o movimiento), ver
   * trial-balance-by-third-party.ts para la regla de saldos iniciales. */
  async getTrialBalanceByThirdParty(from: Date, to: Date, branchId?: string): Promise<TrialBalanceByThirdParty> {
    const [accounts, lines] = await Promise.all([this.accountRepo.list(), this.journalRepo.listPostedLines({ to, branchId })]);
    const thirdPartyByKey = await this.thirdPartyResolver.resolveForLines(lines);
    return buildTrialBalanceByThirdParty({ from, to, accounts, lines, thirdPartyByKey });
  }

  async getIncomeStatement(from: Date, to: Date, costCenterId?: string, branchId?: string): Promise<IncomeStatement> {
    const accounts = await this.accountRepo.list();
    // El comprobante de cierre anual deja los resultados en cero: se excluye para que el año cerrado
    // siga mostrando sus ingresos y gastos (ver annual-closing.use-case.ts).
    const lines = (await this.journalRepo.listPostedLines({ from, to, costCenterId, branchId })).filter(
      (l) => l.sourceType !== ANNUAL_CLOSING_SOURCE
    );
    const byAccount = this.aggregateByAccount(lines);

    const income: AccountBalance[] = [];
    const expenses: AccountBalance[] = [];

    for (const account of accounts) {
      const agg = byAccount.get(account.id);
      if (!agg) continue;

      if (account.type === "INCOME") {
        this.pushIfNonZero(income, account, round2(agg.credit - agg.debit));
      } else if (account.type === "EXPENSE") {
        this.pushIfNonZero(expenses, account, round2(agg.debit - agg.credit));
      }
    }

    const totalIncome = round2(income.reduce((sum, a) => sum + a.balance, 0));
    const totalExpenses = round2(expenses.reduce((sum, a) => sum + a.balance, 0));
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      income,
      totalIncome,
      expenses,
      totalExpenses,
      netIncome: round2(totalIncome - totalExpenses),
    };
  }

  async getLedger(accountId: string, from?: Date, to?: Date, costCenterId?: string, branchId?: string): Promise<LedgerEntry[]> {
    const account = await this.accountRepo.findByIdOrThrow(accountId);
    const lines = await this.journalRepo.listPostedLines({ accountId, from, to, costCenterId, branchId });
    const normalDebit = account.type === "ASSET" || account.type === "EXPENSE";

    let running = 0;
    return lines.map((l) => {
      running += normalDebit ? l.debit - l.credit : l.credit - l.debit;
      return {
        entryId: l.entryId,
        entryNumber: l.entryNumber,
        date: l.date.toISOString(),
        description: l.description,
        debit: l.debit,
        credit: l.credit,
        runningBalance: round2(running),
      };
    });
  }

  /**
   * Flujo de caja simplificado: entradas/salidas de CashMovement (SALE_IN/INCOME/DEPOSIT =
   * entrada, EXPENSE/WITHDRAWAL = salida) y de BankTransaction (CREDIT = entrada, DEBIT = salida
   * -- ver aviso en domain/bank-transaction.repository.ts). No es un Estado de Flujo de Efectivo
   * formal (metodo indirecto desde el Estado de Resultados) -- es un resumen directo de
   * movimientos de caja/banco en el periodo.
   */
  async getCashFlow(from: Date, to: Date): Promise<CashFlowReport> {
    const [cashLines, bankLines] = await Promise.all([
      this.cashSessionRepo.sumMovementsByType(from, to),
      this.bankTransactionRepo.sumByType(from, to),
    ]);

    let totalCashIn = 0;
    let totalCashOut = 0;
    for (const line of cashLines) {
      if (CASH_INFLOW_TYPES.has(line.type)) totalCashIn += line.total;
      else totalCashOut += line.total;
    }

    let totalBankIn = 0;
    let totalBankOut = 0;
    for (const line of bankLines) {
      if (line.type === BANK_INFLOW_TYPE) totalBankIn += line.total;
      else totalBankOut += line.total;
    }

    const netCash = round2(totalCashIn - totalCashOut);
    const netBank = round2(totalBankIn - totalBankOut);

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      cash: cashLines.map((l) => ({ type: l.type, total: round2(l.total) })),
      totalCashIn: round2(totalCashIn),
      totalCashOut: round2(totalCashOut),
      netCash,
      bank: bankLines.map((l) => ({ type: l.type, total: round2(l.total) })),
      totalBankIn: round2(totalBankIn),
      totalBankOut: round2(totalBankOut),
      netBank,
      netCashFlow: round2(netCash + netBank),
    };
  }

  private aggregateByAccount(lines: { accountId: string; debit: number; credit: number }[]) {
    const byAccount = new Map<string, { debit: number; credit: number }>();
    for (const line of lines) {
      const agg = byAccount.get(line.accountId) ?? { debit: 0, credit: 0 };
      agg.debit += line.debit;
      agg.credit += line.credit;
      byAccount.set(line.accountId, agg);
    }
    return byAccount;
  }

  private pushIfNonZero(
    target: AccountBalance[],
    account: { id: string; code: string; name: string },
    balance: number
  ): void {
    if (balance !== 0) target.push({ accountId: account.id, code: account.code, name: account.name, balance });
  }
}
