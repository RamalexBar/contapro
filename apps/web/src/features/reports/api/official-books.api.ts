import { apiFetch } from "../../../lib/api-client";

export type OfficialBook = "mayor" | "diario" | "inventarios" | "patrimonio";
export type BookLevel = 0 | 1 | 2 | 4 | 6;

export interface BalanceRow {
  code: string;
  name: string;
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

interface Header {
  company: string;
  nit: string;
  from: string;
  to: string;
  level: BookLevel;
}

export type OfficialBookResponse =
  | (Header & { book: "mayor"; rows: BalanceRow[]; totalDebit: number; totalCredit: number })
  | (Header & {
      book: "diario";
      days: { date: string; rows: { code: string; name: string; debit: number; credit: number }[]; totalDebit: number; totalCredit: number }[];
      totalDebit: number;
      totalCredit: number;
    })
  | (Header & {
      book: "inventarios";
      asOf: string;
      assets: BalanceRow[];
      liabilities: BalanceRow[];
      equity: BalanceRow[];
      totalAssets: number;
      totalLiabilities: number;
      totalEquity: number;
      netIncome: number;
      difference: number;
    })
  | (Header & {
      book: "patrimonio";
      rows: { code: string; name: string; opening: number; increases: number; decreases: number; closing: number }[];
      totalOpening: number;
      totalIncreases: number;
      totalDecreases: number;
      totalClosing: number;
      periodResult: number;
      resultAlreadyInEquity: boolean;
      totalEquityWithResult: number;
    });

export function getOfficialBook(params: { book: OfficialBook; from: string; to: string; level: BookLevel }): Promise<OfficialBookResponse> {
  const q = new URLSearchParams({ book: params.book, from: params.from, to: params.to, level: String(params.level) });
  return apiFetch(`/reports/official-books?${q.toString()}`);
}
