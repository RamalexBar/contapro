import { describe, expect, it } from "vitest";
import { buildEquityChangesBook, buildGeneralLedgerBook, buildInventoryAndBalancesBook, buildJournalBook, type BookAccount, type BookLine } from "./official-books";

const accounts: BookAccount[] = [
  { id: "caja", code: "110505", name: "Caja general", type: "ASSET" },
  { id: "banco", code: "111005", name: "Bancos nacionales", type: "ASSET" },
  { id: "capital", code: "311505", name: "Aportes sociales", type: "EQUITY" },
  { id: "utilidades", code: "360505", name: "Utilidad del ejercicio", type: "EQUITY" },
  { id: "ventas", code: "413595", name: "Otras ventas", type: "INCOME" },
  { id: "gasto", code: "513505", name: "Aseo", type: "EXPENSE" },
  { id: "c1105", code: "1105", name: "Caja", type: "ASSET" },
];

const d = (s: string) => new Date(`${s}T12:00:00-05:00`);
const line = (accountId: string, date: string, debit: number, credit: number, sourceType: string | null = null): BookLine => ({
  accountId,
  date: d(date),
  debit,
  credit,
  sourceType,
  sourceId: null,
});

const lines: BookLine[] = [
  // 2025: capital inicial
  line("banco", "2025-12-01", 1000, 0),
  line("capital", "2025-12-01", 0, 1000),
  // 2026: venta de contado y un gasto
  line("caja", "2026-03-10", 500, 0),
  line("ventas", "2026-03-10", 0, 500),
  line("gasto", "2026-03-10", 100, 0),
  line("banco", "2026-03-10", 0, 100),
  line("banco", "2026-04-02", 200, 0),
  line("caja", "2026-04-02", 0, 200),
];

const from = d("2026-01-01");
const to = new Date("2026-12-31T23:59:59-05:00");

describe("official books", () => {
  it("Libro Mayor y Balances rolls up to the requested level with balanced movement", () => {
    const book = buildGeneralLedgerBook({ from, to, level: 4, accounts, lines });
    expect(book.rows.find((r) => r.code === "1110")).toMatchObject({ name: "Cuenta 1110", opening: 1000, debit: 200, credit: 100, closing: 1100 });
    expect(book.rows.find((r) => r.code === "1105")).toMatchObject({ name: "Caja", opening: 0, debit: 500, credit: 200, closing: 300 });
    expect(book.totalDebit).toBe(book.totalCredit);
    const classes = buildGeneralLedgerBook({ from, to, level: 1, accounts, lines });
    expect(classes.rows.map((r) => `${r.code} ${r.name} ${r.closing}`)).toEqual(["1 Activo 1400", "3 Patrimonio 1000", "4 Ingresos 500", "5 Gastos 100"]);
  });

  it("Libro Diario groups by day and account", () => {
    const book = buildJournalBook({ from, to, level: 0, accounts, lines });
    expect(book.days.map((x) => x.date)).toEqual(["2026-03-10", "2026-04-02"]);
    expect(book.days[0]).toMatchObject({ totalDebit: 600, totalCredit: 600 });
    expect(book.days[0]!.rows.map((r) => r.code)).toEqual(["110505", "111005", "413595", "513505"]);
    expect(book).toMatchObject({ totalDebit: 800, totalCredit: 800 });
  });

  it("Inventarios y Balances squares assets with liabilities, equity and the year's result", () => {
    const book = buildInventoryAndBalancesBook({ asOf: to, level: 0, accounts, lines });
    expect(book).toMatchObject({ totalAssets: 1400, totalLiabilities: 0, totalEquity: 1000, netIncome: 400, difference: 0 });
  });

  it("Cambios en el patrimonio adds the period result unless the annual closing already moved it", () => {
    const open = buildEquityChangesBook({ from, to, level: 0, accounts, lines, closingSourceType: "AnnualClosing" });
    expect(open).toMatchObject({ totalOpening: 1000, totalClosing: 1000, periodResult: 400, resultAlreadyInEquity: false, totalEquityWithResult: 1400 });
    const closed = buildEquityChangesBook({
      from,
      to,
      level: 0,
      accounts,
      lines: [...lines, line("ventas", "2026-12-31", 500, 0, "AnnualClosing"), line("gasto", "2026-12-31", 0, 100, "AnnualClosing"), line("utilidades", "2026-12-31", 0, 400, "AnnualClosing")],
      closingSourceType: "AnnualClosing",
    });
    expect(closed).toMatchObject({ totalIncreases: 400, totalClosing: 1400, periodResult: 400, resultAlreadyInEquity: true, totalEquityWithResult: 1400 });
  });
});

describe("official books - anos anteriores sin cierre (historia de Siigo)", () => {
  const history: BookLine[] = [
    line("banco", "2024-02-01", 1000, 0),
    line("capital", "2024-02-01", 0, 1000),
    line("caja", "2025-05-10", 800, 0),
    line("ventas", "2025-05-10", 0, 800),
    line("gasto", "2025-06-10", 300, 0),
    line("caja", "2025-06-10", 0, 300),
    line("caja", "2026-03-10", 100, 0),
    line("ventas", "2026-03-10", 0, 100),
  ];

  it("Libro Mayor y Balances: el saldo anterior de 2026 incluye la utilidad de 2025 sin cerrar y cuadra", () => {
    const book = buildGeneralLedgerBook({ from, to, level: 0, accounts, lines: history });
    expect(book.rows.find((r) => r.code === "37")).toMatchObject({ name: "Resultados de ejercicios anteriores (sin cierre)", opening: 500, closing: 500 });
    expect(book.rows.find((r) => r.code === "413595")).toMatchObject({ opening: 0, closing: 100 });
    const classes = buildGeneralLedgerBook({ from, to, level: 1, accounts, lines: history });
    expect(classes.rows.map((r) => `${r.code} ${r.opening}`)).toEqual(["1 1500", "3 1500", "4 0"]);
  });

  it("Inventarios y Balances cuadra con los anos anteriores sin cerrar en patrimonio", () => {
    const book = buildInventoryAndBalancesBook({ asOf: to, level: 0, accounts, lines: history });
    expect(book).toMatchObject({ totalAssets: 1600, totalEquity: 1500, netIncome: 100, difference: 0 });
  });

  it("Cambios en el patrimonio: el saldo inicial incluye los anos anteriores sin cerrar", () => {
    const book = buildEquityChangesBook({ from, to, level: 0, accounts, lines: history, closingSourceType: "AnnualClosing" });
    expect(book).toMatchObject({ totalOpening: 1500, periodResult: 100, totalEquityWithResult: 1600 });
  });
});
