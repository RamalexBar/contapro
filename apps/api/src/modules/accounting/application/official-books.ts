import { round2 } from "@erp/shared-utils";
import type { AccountType } from "../domain/chart-of-accounts.repository";
import { buildTrialBalanceByThirdParty, PRIOR_YEARS_RESULT_CODE, type TrialBalanceLine } from "./trial-balance-by-third-party";

/**
 * Libros oficiales (como los de Siigo): Libro Mayor y Balances, Libro Diario, Inventarios y Balances y Estado de
 * cambios en el patrimonio. Todos salen de los comprobantes POSTED; estas funciones son puras.
 *
 * Nivel: 1 clase, 2 grupo, 4 cuenta, 6 subcuenta, 0 = auxiliar (la cuenta tal como se movio).
 */
export type BookLevel = 0 | 1 | 2 | 4 | 6;

export interface BookAccount {
  id: string;
  code: string;
  name: string;
  type: AccountType;
}

export interface BookLine extends TrialBalanceLine {}

export interface BalanceRow {
  code: string;
  name: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

const CLASS_NAMES: Record<string, string> = {
  "1": "Activo",
  "2": "Pasivo",
  "3": "Patrimonio",
  "4": "Ingresos",
  "5": "Gastos",
  "6": "Costos de ventas",
  "7": "Costos de producción o de operación",
  "8": "Cuentas de orden deudoras",
  "9": "Cuentas de orden acreedoras",
};

const prefixOf = (code: string, level: BookLevel) => (level === 0 || code.length <= level ? code : code.slice(0, level));

function nameFor(code: string, byCode: Map<string, string>): string {
  return byCode.get(code) ?? CLASS_NAMES[code] ?? `Cuenta ${code}`;
}

/** Suma filas de detalle al nivel pedido. Las filas de una misma clase tienen la misma naturaleza. */
function rollUp(rows: BalanceRow[], level: BookLevel, accounts: BookAccount[]): BalanceRow[] {
  const byCode = new Map(accounts.map((a) => [a.code, a.name]));
  const out = new Map<string, BalanceRow>();
  for (const r of rows) {
    const code = prefixOf(r.code, level);
    const acc = out.get(code) ?? { code, name: level === 0 ? r.name : nameFor(code, byCode), opening: 0, debit: 0, credit: 0, closing: 0 };
    acc.opening = round2(acc.opening + r.opening);
    acc.debit = round2(acc.debit + r.debit);
    acc.credit = round2(acc.credit + r.credit);
    acc.closing = round2(acc.closing + r.closing);
    out.set(code, acc);
  }
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code));
}

function detailRows(from: Date, to: Date, accounts: BookAccount[], lines: BookLine[]): BalanceRow[] {
  const tb = buildTrialBalanceByThirdParty({ from, to, accounts, lines, thirdPartyByKey: new Map() });
  return tb.accounts.map((a) => ({ code: a.code, name: a.name, opening: a.opening, debit: a.debit, credit: a.credit, closing: a.closing }));
}

export interface GeneralLedgerBook {
  rows: BalanceRow[];
  totalDebit: number;
  totalCredit: number;
}

/** Libro Mayor y Balances: saldo anterior, debitos, creditos y nuevo saldo de cada cuenta en el periodo. */
export function buildGeneralLedgerBook(p: { from: Date; to: Date; level: BookLevel; accounts: BookAccount[]; lines: BookLine[] }): GeneralLedgerBook {
  const rows = rollUp(detailRows(p.from, p.to, p.accounts, p.lines), p.level, p.accounts);
  return {
    rows,
    totalDebit: round2(rows.reduce((s, r) => s + r.debit, 0)),
    totalCredit: round2(rows.reduce((s, r) => s + r.credit, 0)),
  };
}

export interface JournalBookDay {
  date: string;
  rows: { code: string; name: string; debit: number; credit: number }[];
  totalDebit: number;
  totalCredit: number;
}

export interface JournalBook {
  days: JournalBookDay[];
  totalDebit: number;
  totalCredit: number;
}

/** Fecha en Colombia (UTC-5 fijo) como aaaa-mm-dd. */
function bogotaDay(date: Date): string {
  return new Date(date.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

/** Libro Diario (oficial): movimiento debito y credito de cada cuenta, resumido por dia. */
export function buildJournalBook(p: { from: Date; to: Date; level: BookLevel; accounts: BookAccount[]; lines: BookLine[] }): JournalBook {
  const accountById = new Map(p.accounts.map((a) => [a.id, a]));
  const byCode = new Map(p.accounts.map((a) => [a.code, a.name]));
  const days = new Map<string, Map<string, { code: string; name: string; debit: number; credit: number }>>();
  for (const line of p.lines) {
    if (line.date < p.from || line.date > p.to) continue;
    const account = accountById.get(line.accountId);
    if (!account) continue;
    const day = bogotaDay(line.date);
    const code = prefixOf(account.code, p.level);
    const rows = days.get(day) ?? new Map();
    const row = rows.get(code) ?? { code, name: p.level === 0 ? account.name : nameFor(code, byCode), debit: 0, credit: 0 };
    row.debit = round2(row.debit + line.debit);
    row.credit = round2(row.credit + line.credit);
    rows.set(code, row);
    days.set(day, rows);
  }
  const out: JournalBookDay[] = [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, rows]) => {
      const list = [...rows.values()].sort((a, b) => a.code.localeCompare(b.code));
      return {
        date,
        rows: list,
        totalDebit: round2(list.reduce((s, r) => s + r.debit, 0)),
        totalCredit: round2(list.reduce((s, r) => s + r.credit, 0)),
      };
    });
  return {
    days: out,
    totalDebit: round2(out.reduce((s, d) => s + d.totalDebit, 0)),
    totalCredit: round2(out.reduce((s, d) => s + d.totalCredit, 0)),
  };
}

export interface InventoryAndBalancesBook {
  asOf: string;
  assets: BalanceRow[];
  liabilities: BalanceRow[];
  equity: BalanceRow[];
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  /** Ingresos - gastos y costos del ano hasta la fecha (cero si ya se hizo el cierre anual). */
  netIncome: number;
  /** totalAssets - (totalLiabilities + totalEquity + netIncome): cero si cuadra. */
  difference: number;
}

/** Libro de Inventarios y Balances: saldos de activo, pasivo y patrimonio a una fecha, mas el resultado del ano. */
export function buildInventoryAndBalancesBook(p: { asOf: Date; level: BookLevel; accounts: BookAccount[]; lines: BookLine[] }): InventoryAndBalancesBook {
  const yearStart = new Date(`${bogotaDay(p.asOf).slice(0, 4)}-01-01T00:00:00.000-05:00`);
  const detail = detailRows(yearStart, p.asOf, p.accounts, p.lines).filter((r) => r.closing !== 0);
  const typeByCode = new Map(p.accounts.map((a) => [a.code, a.type]));
  // Resultado de anos anteriores sin cierre: fila calculada que va en patrimonio.
  if (!typeByCode.has(PRIOR_YEARS_RESULT_CODE)) typeByCode.set(PRIOR_YEARS_RESULT_CODE, "EQUITY");
  const pick = (type: AccountType) => detail.filter((r) => typeByCode.get(r.code) === type);
  const sum = (rows: BalanceRow[]) => round2(rows.reduce((s, r) => s + r.closing, 0));
  const assets = rollUp(pick("ASSET"), p.level, p.accounts);
  const liabilities = rollUp(pick("LIABILITY"), p.level, p.accounts);
  const equity = rollUp(pick("EQUITY"), p.level, p.accounts);
  const netIncome = round2(sum(pick("INCOME")) - sum(pick("EXPENSE")));
  const totalAssets = sum(assets);
  const totalLiabilities = sum(liabilities);
  const totalEquity = sum(equity);
  return {
    asOf: bogotaDay(p.asOf),
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    netIncome,
    difference: round2(totalAssets - totalLiabilities - totalEquity - netIncome),
  };
}

export interface EquityChangesBook {
  rows: { code: string; name: string; opening: number; increases: number; decreases: number; closing: number }[];
  totalOpening: number;
  totalIncreases: number;
  totalDecreases: number;
  totalClosing: number;
  /** Resultado del periodo (ingresos - gastos y costos), sin el comprobante de cierre anual. */
  periodResult: number;
  /** true si el cierre anual ya paso el resultado a patrimonio dentro del periodo (no se suma otra vez). */
  resultAlreadyInEquity: boolean;
  /** Patrimonio al final, con el resultado del periodo si todavia no se ha cerrado. */
  totalEquityWithResult: number;
}

/** Estado de cambios en el patrimonio: saldo inicial, aumentos (creditos), disminuciones (debitos) y saldo final. */
export function buildEquityChangesBook(p: {
  from: Date;
  to: Date;
  level: BookLevel;
  accounts: BookAccount[];
  lines: BookLine[];
  closingSourceType: string;
}): EquityChangesBook {
  const equityIds = new Set(p.accounts.filter((a) => a.type === "EQUITY").map((a) => a.id));
  const equity = rollUp(
    detailRows(p.from, p.to, p.accounts, p.lines).filter(
      (r) => r.code === PRIOR_YEARS_RESULT_CODE || p.accounts.some((a) => a.code === r.code && equityIds.has(a.id))
    ),
    p.level,
    p.accounts
  );
  const typeById = new Map(p.accounts.map((a) => [a.id, a.type]));
  let periodResult = 0;
  let resultAlreadyInEquity = false;
  for (const l of p.lines) {
    if (l.date < p.from || l.date > p.to) continue;
    if (l.sourceType === p.closingSourceType) {
      resultAlreadyInEquity = true;
      continue;
    }
    const type = typeById.get(l.accountId);
    if (type === "INCOME" || type === "EXPENSE") periodResult += l.credit - l.debit;
  }
  const rows = equity.map((r) => ({ code: r.code, name: r.name, opening: r.opening, increases: r.credit, decreases: r.debit, closing: r.closing }));
  const total = (k: "opening" | "increases" | "decreases" | "closing") => round2(rows.reduce((s, r) => s + r[k], 0));
  const totalClosing = total("closing");
  periodResult = round2(periodResult);
  return {
    rows,
    totalOpening: total("opening"),
    totalIncreases: total("increases"),
    totalDecreases: total("decreases"),
    totalClosing,
    periodResult,
    resultAlreadyInEquity,
    totalEquityWithResult: round2(totalClosing + (resultAlreadyInEquity ? 0 : periodResult)),
  };
}
