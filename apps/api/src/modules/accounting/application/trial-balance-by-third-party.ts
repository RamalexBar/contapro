import { round2 } from "@erp/shared-utils";
import type { AccountType } from "../domain/chart-of-accounts.repository";
import { thirdPartyKeyOf, type ThirdPartyRef } from "../domain/third-party-resolver";

export interface TrialBalanceLine {
  accountId: string;
  date: Date;
  debit: number;
  credit: number;
  sourceType: string | null;
  sourceId: string | null;
  thirdPartyType?: string | null;
  thirdPartyId?: string | null;
}

export interface TrialBalanceAmounts {
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

export interface TrialBalanceThirdPartyRow extends TrialBalanceAmounts {
  /** null = "Sin tercero identificado" (consumidor final, cierres de caja, nomina global, ajustes...). */
  thirdPartyId: string | null;
  name: string;
  document: string | null;
}

export interface TrialBalanceAccountRow extends TrialBalanceAmounts {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  /** DEBIT: activos y gastos/costos (saldo = debitos - creditos). CREDIT: pasivos, patrimonio e ingresos. */
  nature: "DEBIT" | "CREDIT";
  thirdParties: TrialBalanceThirdPartyRow[];
}

export interface TrialBalanceByThirdParty {
  from: string;
  to: string;
  accounts: TrialBalanceAccountRow[];
  /** Movimiento del periodo: en una contabilidad cuadrada totalDebit === totalCredit. */
  totalDebit: number;
  totalCredit: number;
}

const UNIDENTIFIED = "Sin tercero identificado";
const NOMINAL_TYPES = new Set<AccountType>(["INCOME", "EXPENSE"]);

/**
 * Fila calculada (no es una cuenta del plan) con el resultado de los anos anteriores que no tienen comprobante de
 * cierre anual (ej. la historia importada de Siigo, que nunca cerro). Codigo "37" = grupo PUC "Resultados de
 * ejercicios anteriores", para que quede en patrimonio y el saldo anterior cuadre sin hacer ningun comprobante.
 */
export const PRIOR_YEARS_RESULT_CODE = "37";
export const PRIOR_YEARS_RESULT_ACCOUNT_ID = "prior-years-result";
export const PRIOR_YEARS_RESULT_NAME = "Resultados de ejercicios anteriores (sin cierre)";

function natureOf(type: AccountType): "DEBIT" | "CREDIT" {
  return type === "ASSET" || type === "EXPENSE" ? "DEBIT" : "CREDIT";
}

function signed(nature: "DEBIT" | "CREDIT", debit: number, credit: number): number {
  return nature === "DEBIT" ? debit - credit : credit - debit;
}

/**
 * Balance de prueba por tercero: por cada cuenta con saldo o movimiento, saldo inicial, debitos, creditos y saldo
 * final del periodo, abiertos por tercero (cliente/proveedor/empleado/beneficiario del documento que origino cada
 * comprobante).
 *
 * El saldo inicial de las cuentas de balance (activo, pasivo, patrimonio) es todo lo anterior a `from`. El de las de
 * resultado (ingresos, gastos y costos) arranca el 1 de enero del ano de `from`. Lo que esas cuentas acumularon en
 * anos anteriores y nunca se cerro (sin comprobante de cierre anual) sale como saldo inicial de la fila calculada
 * PRIOR_YEARS_RESULT_CODE, asi el saldo anterior de cada ano cuadra sin sumar ni restar a mano. Con el cierre anual
 * hecho, ingresos y gastos de ese ano suman cero y la fila desaparece sola.
 *
 * @param lines lineas POSTED hasta `to` inclusive (todo el historico; esta funcion separa saldo inicial y periodo)
 * @param thirdPartyByKey tercero de cada linea, clave segun thirdPartyKeyOf (tercero propio de la linea o documento origen)
 */
export function buildTrialBalanceByThirdParty(params: {
  from: Date;
  to: Date;
  accounts: Array<{ id: string; code: string; name: string; type: AccountType }>;
  lines: TrialBalanceLine[];
  thirdPartyByKey: Map<string, ThirdPartyRef>;
}): TrialBalanceByThirdParty {
  const { from, to, accounts, lines, thirdPartyByKey } = params;
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  // 1 de enero en Colombia (UTC-5 fijo) del ano en que cae `from` en Colombia.
  const fromYearInBogota = new Date(from.getTime() - 5 * 3600 * 1000).getUTCFullYear();
  const fiscalYearStart = new Date(`${fromYearInBogota}-01-01T00:00:00.000-05:00`);

  type Acc = { openDebit: number; openCredit: number; debit: number; credit: number; name: string; document: string | null };
  const byAccount = new Map<string, Map<string, Acc>>();
  // Ingresos menos gastos y costos de anos anteriores al de `from` (cero si cada ano tiene su cierre).
  let priorYearsResult = 0;

  for (const line of lines) {
    const account = accountById.get(line.accountId);
    if (!account || line.date > to) continue;
    const inPeriod = line.date >= from;
    if (!inPeriod && NOMINAL_TYPES.has(account.type) && line.date < fiscalYearStart) {
      priorYearsResult += line.credit - line.debit;
      continue;
    }

    const lineKey = thirdPartyKeyOf(line);
    const ref = lineKey ? thirdPartyByKey.get(lineKey) : undefined;
    const key = ref ? ref.id : "";
    const parties = byAccount.get(account.id) ?? new Map<string, Acc>();
    const acc = parties.get(key) ?? { openDebit: 0, openCredit: 0, debit: 0, credit: 0, name: ref?.name ?? UNIDENTIFIED, document: ref?.document ?? null };
    if (inPeriod) {
      acc.debit += line.debit;
      acc.credit += line.credit;
    } else {
      acc.openDebit += line.debit;
      acc.openCredit += line.credit;
    }
    parties.set(key, acc);
    byAccount.set(account.id, parties);
  }

  const rows: TrialBalanceAccountRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  for (const account of [...accounts].sort((a, b) => a.code.localeCompare(b.code))) {
    const parties = byAccount.get(account.id);
    if (!parties) continue;
    const nature = natureOf(account.type);

    const thirdParties: TrialBalanceThirdPartyRow[] = [];
    for (const [key, acc] of parties) {
      const opening = round2(signed(nature, acc.openDebit, acc.openCredit));
      const debit = round2(acc.debit);
      const credit = round2(acc.credit);
      const closing = round2(opening + signed(nature, debit, credit));
      if (opening === 0 && debit === 0 && credit === 0 && closing === 0) continue;
      thirdParties.push({ thirdPartyId: key || null, name: acc.name, document: acc.document, opening, debit, credit, closing });
    }
    if (thirdParties.length === 0) continue;
    // Terceros identificados en orden alfabetico, "Sin tercero identificado" al final.
    thirdParties.sort((a, b) => (a.thirdPartyId === null ? 1 : b.thirdPartyId === null ? -1 : a.name.localeCompare(b.name)));

    const sum = (field: keyof TrialBalanceAmounts) => round2(thirdParties.reduce((s, p) => s + p[field], 0));
    const row: TrialBalanceAccountRow = {
      accountId: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      nature,
      opening: sum("opening"),
      debit: sum("debit"),
      credit: sum("credit"),
      closing: sum("closing"),
      thirdParties,
    };
    totalDebit += row.debit;
    totalCredit += row.credit;
    rows.push(row);
  }

  const prior = round2(priorYearsResult);
  if (prior !== 0) {
    const amounts = { opening: prior, debit: 0, credit: 0, closing: prior };
    const row: TrialBalanceAccountRow = {
      accountId: PRIOR_YEARS_RESULT_ACCOUNT_ID,
      code: PRIOR_YEARS_RESULT_CODE,
      name: PRIOR_YEARS_RESULT_NAME,
      type: "EQUITY",
      nature: "CREDIT",
      ...amounts,
      thirdParties: [{ thirdPartyId: null, name: UNIDENTIFIED, document: null, ...amounts }],
    };
    // Antes de las cuentas que empiezan por "37" y despues de las demas de patrimonio (orden por codigo).
    const at = rows.findIndex((r) => r.code.localeCompare(PRIOR_YEARS_RESULT_CODE) > 0);
    rows.splice(at === -1 ? rows.length : at, 0, row);
  }

  return { from: from.toISOString(), to: to.toISOString(), accounts: rows, totalDebit: round2(totalDebit), totalCredit: round2(totalCredit) };
}
