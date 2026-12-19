import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PageHeader } from "../../../components/ui/PageHeader";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { getOfficialBook, type BalanceRow, type BookLevel, type OfficialBook, type OfficialBookResponse } from "../api/official-books.api";

const BOOK_TITLES: Record<OfficialBook, string> = {
  mayor: "Libro Mayor y Balances",
  diario: "Libro Diario",
  inventarios: "Libro de Inventarios y Balances",
  patrimonio: "Estado de Cambios en el Patrimonio",
};
const BOOKS = Object.keys(BOOK_TITLES) as OfficialBook[];

const LEVELS: { value: BookLevel; label: string }[] = [
  { value: 1, label: "Clase" },
  { value: 2, label: "Grupo" },
  { value: 4, label: "Cuenta" },
  { value: 6, label: "Subcuenta" },
  { value: 0, label: "Auxiliar" },
];

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
const money = (n: number) => (n === 0 ? "" : formatCOP(n));

/**
 * Libros oficiales, como en Siigo: Mayor y Balances, Diario, Inventarios y Balances y Cambios en el patrimonio, con
 * encabezado de la empresa, Excel e impresión (para foliar o firmar).
 */
export function OfficialBooksPage() {
  const [params, setParams] = useSearchParams();
  const book = (BOOKS.includes(params.get("book") as OfficialBook) ? params.get("book") : "mayor") as OfficialBook;
  const year = today().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(today());
  const [level, setLevel] = useState<BookLevel>(4);
  const printRef = useRef<HTMLDivElement>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["official-book", book, from, to, level],
    queryFn: () => getOfficialBook({ book, from, to, level }),
    enabled: !!from && !!to && from <= to,
  });

  const period = book === "inventarios" ? `A ${to}` : `Del ${from} al ${to}`;

  function exportExcel(d: OfficialBookResponse) {
    const head: unknown[][] = [[d.company], [`NIT ${d.nit}`], [BOOK_TITLES[d.book]], [period], []];
    let rows: unknown[][] = [];
    let widths = [12, 44, 16, 16, 16, 16];
    if (d.book === "mayor") {
      rows = [
        ["Código", "Cuenta", "Saldo anterior", "Débitos", "Créditos", "Nuevo saldo"],
        ...d.rows.map((r) => [r.code, r.name, r.opening, r.debit, r.credit, r.closing]),
        ["", "Totales", "", d.totalDebit, d.totalCredit, ""],
      ];
    } else if (d.book === "diario") {
      rows = [["Fecha", "Código", "Cuenta", "Débitos", "Créditos"]];
      for (const day of d.days) {
        rows.push(...day.rows.map((r) => [day.date, r.code, r.name, r.debit, r.credit]));
        rows.push([day.date, "", "Total del día", day.totalDebit, day.totalCredit]);
      }
      rows.push(["", "", "Totales", d.totalDebit, d.totalCredit]);
      widths = [12, 12, 44, 16, 16];
    } else if (d.book === "inventarios") {
      const section = (title: string, list: BalanceRow[], total: number) => [[title], ...list.map((r) => [r.code, r.name, r.closing]), ["", `Total ${title.toLowerCase()}`, total], []];
      rows = [
        ["Código", "Cuenta", "Saldo"],
        ...section("Activo", d.assets, d.totalAssets),
        ...section("Pasivo", d.liabilities, d.totalLiabilities),
        ...section("Patrimonio", d.equity, d.totalEquity),
        ["", "Resultado del ejercicio", d.netIncome],
        ["", "Total pasivo y patrimonio", d.totalLiabilities + d.totalEquity + d.netIncome],
      ];
      widths = [12, 44, 18];
    } else {
      rows = [
        ["Código", "Cuenta", "Saldo inicial", "Aumentos", "Disminuciones", "Saldo final"],
        ...d.rows.map((r) => [r.code, r.name, r.opening, r.increases, r.decreases, r.closing]),
        ["", "Totales", d.totalOpening, d.totalIncreases, d.totalDecreases, d.totalClosing],
        ["", d.resultAlreadyInEquity ? "Resultado del periodo (ya incluido por el cierre anual)" : "Resultado del periodo", "", "", "", d.periodResult],
        ["", "Patrimonio total", "", "", "", d.totalEquityWithResult],
      ];
    }
    return downloadWorkbook(`${BOOK_TITLES[d.book].toLowerCase().replace(/\s+/g, "-")}-${from}-${to}.xlsx`, "Libro", [...head, ...rows], widths);
  }

  function print() {
    const html = printRef.current?.innerHTML;
    if (!html) return;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${BOOK_TITLES[book]}</title><style>
      body{font-family:Arial,sans-serif;font-size:11px;color:#111;margin:24px}
      h1{font-size:15px;margin:0} h2{font-size:13px;margin:4px 0} p{margin:2px 0}
      table{width:100%;border-collapse:collapse;margin-top:10px} th,td{border-bottom:1px solid #ddd;padding:3px 5px;text-align:left}
      td.n,th.n{text-align:right;white-space:nowrap} tr.t td{font-weight:bold;border-top:1px solid #111} tr.s td{font-weight:bold;background:#f3f3f3}
      @page{margin:14mm}
    </style></head><body>${html}</body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  return (
    <AppLayout>
      <PageHeader
        title="Libros oficiales"
        subtitle="Libros de contabilidad con el encabezado de la empresa, para imprimir, foliar o entregar al contador"
        actions={
          data && (
            <>
              <Button variant="secondary" onClick={() => void exportExcel(data)}>
                <Download size={16} className="text-success-700" aria-hidden="true" />
                Descargar Excel
              </Button>
              <Button variant="secondary" onClick={print}>
                <Printer size={16} aria-hidden="true" />
                Imprimir
              </Button>
            </>
          )
        }
      />
      <ModuleTabs
        label="Libros oficiales"
        value={book}
        onChange={(v) => setParams({ book: v })}
        tabs={BOOKS.map((b) => ({ value: b, label: BOOK_TITLES[b] }))}
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          {book !== "inventarios" && <Input label="Desde" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}
          <Input label={book === "inventarios" ? "Fecha de corte" : "Hasta"} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          <Select label="Nivel" value={String(level)} onChange={(e) => setLevel(Number(e.target.value) as BookLevel)}>
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </Select>
        </div>
      </Card>

      {error && <Alert tone="danger">{(error as Error).message}</Alert>}
      {isLoading && <Spinner />}
      {data && data.book === book && (
        <Card noPadding>
          <div ref={printRef} className="overflow-x-auto p-4 text-sm">
            <div className="mb-3 text-center">
              <h1 className="text-base font-semibold text-slate-900">{data.company}</h1>
              <p className="text-slate-600">NIT {data.nit}</p>
              <h2 className="mt-1 font-semibold text-slate-900">{BOOK_TITLES[data.book]}</h2>
              <p className="text-slate-600">{period}</p>
            </div>
            <BookTable data={data} />
          </div>
        </Card>
      )}
    </AppLayout>
  );
}

const th = "border-b border-slate-200 px-2 py-2 text-left text-xs font-semibold uppercase text-slate-600";
const thn = `${th} n text-right`;
const td = "border-b border-slate-100 px-2 py-1.5";
const tdn = `${td} n text-right tabular-nums whitespace-nowrap`;

function BookTable({ data }: { data: OfficialBookResponse }) {
  if (data.book === "mayor") {
    return (
      <table className="w-full">
        <thead>
          <tr>
            <th className={th}>Código</th>
            <th className={th}>Cuenta</th>
            <th className={thn}>Saldo anterior</th>
            <th className={thn}>Débitos</th>
            <th className={thn}>Créditos</th>
            <th className={thn}>Nuevo saldo</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.code} className={r.code.length === 1 ? "s bg-slate-50 font-semibold" : ""}>
              <td className={td}>{r.code}</td>
              <td className={td}>{r.name}</td>
              <td className={tdn}>{money(r.opening)}</td>
              <td className={tdn}>{money(r.debit)}</td>
              <td className={tdn}>{money(r.credit)}</td>
              <td className={tdn}>{money(r.closing)}</td>
            </tr>
          ))}
          <tr className="t font-semibold">
            <td className={td} />
            <td className={td}>Totales</td>
            <td className={tdn} />
            <td className={tdn}>{formatCOP(data.totalDebit)}</td>
            <td className={tdn}>{formatCOP(data.totalCredit)}</td>
            <td className={tdn} />
          </tr>
        </tbody>
      </table>
    );
  }
  if (data.book === "diario") {
    return (
      <table className="w-full">
        <thead>
          <tr>
            <th className={th}>Fecha</th>
            <th className={th}>Código</th>
            <th className={th}>Cuenta</th>
            <th className={thn}>Débitos</th>
            <th className={thn}>Créditos</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map((day) => [
            ...day.rows.map((r) => (
              <tr key={`${day.date}-${r.code}`}>
                <td className={`${td} whitespace-nowrap`}>{day.date}</td>
                <td className={td}>{r.code}</td>
                <td className={td}>{r.name}</td>
                <td className={tdn}>{money(r.debit)}</td>
                <td className={tdn}>{money(r.credit)}</td>
              </tr>
            )),
            <tr key={`${day.date}-total`} className="s bg-slate-50 font-semibold">
              <td className={td} />
              <td className={td} />
              <td className={td}>Total del {day.date}</td>
              <td className={tdn}>{formatCOP(day.totalDebit)}</td>
              <td className={tdn}>{formatCOP(day.totalCredit)}</td>
            </tr>,
          ])}
          <tr className="t font-semibold">
            <td className={td} />
            <td className={td} />
            <td className={td}>Totales</td>
            <td className={tdn}>{formatCOP(data.totalDebit)}</td>
            <td className={tdn}>{formatCOP(data.totalCredit)}</td>
          </tr>
        </tbody>
      </table>
    );
  }
  if (data.book === "inventarios") {
    const section = (title: string, rows: BalanceRow[], total: number) => [
      <tr key={`${title}-h`} className="s bg-slate-50 font-semibold">
        <td className={td} colSpan={3}>
          {title}
        </td>
      </tr>,
      ...rows.map((r) => (
        <tr key={`${title}-${r.code}`}>
          <td className={td}>{r.code}</td>
          <td className={td}>{r.name}</td>
          <td className={tdn}>{formatCOP(r.closing)}</td>
        </tr>
      )),
      <tr key={`${title}-t`} className="t font-semibold">
        <td className={td} />
        <td className={td}>Total {title.toLowerCase()}</td>
        <td className={tdn}>{formatCOP(total)}</td>
      </tr>,
    ];
    return (
      <>
        {data.difference !== 0 && (
          <Alert tone="warning">
            El activo no cuadra con pasivo + patrimonio + resultado por {formatCOP(data.difference)}: revise comprobantes descuadrados o cuentas
            mal clasificadas.
          </Alert>
        )}
        <table className="w-full">
          <thead>
            <tr>
              <th className={th}>Código</th>
              <th className={th}>Cuenta</th>
              <th className={thn}>Saldo</th>
            </tr>
          </thead>
          <tbody>
            {section("Activo", data.assets, data.totalAssets)}
            {section("Pasivo", data.liabilities, data.totalLiabilities)}
            {section("Patrimonio", data.equity, data.totalEquity)}
            <tr>
              <td className={td} />
              <td className={td}>Resultado del ejercicio</td>
              <td className={tdn}>{formatCOP(data.netIncome)}</td>
            </tr>
            <tr className="t font-semibold">
              <td className={td} />
              <td className={td}>Total pasivo y patrimonio</td>
              <td className={tdn}>{formatCOP(data.totalLiabilities + data.totalEquity + data.netIncome)}</td>
            </tr>
          </tbody>
        </table>
      </>
    );
  }
  return (
    <table className="w-full">
      <thead>
        <tr>
          <th className={th}>Código</th>
          <th className={th}>Cuenta</th>
          <th className={thn}>Saldo inicial</th>
          <th className={thn}>Aumentos</th>
          <th className={thn}>Disminuciones</th>
          <th className={thn}>Saldo final</th>
        </tr>
      </thead>
      <tbody>
        {data.rows.map((r) => (
          <tr key={r.code}>
            <td className={td}>{r.code}</td>
            <td className={td}>{r.name}</td>
            <td className={tdn}>{formatCOP(r.opening)}</td>
            <td className={tdn}>{money(r.increases)}</td>
            <td className={tdn}>{money(r.decreases)}</td>
            <td className={tdn}>{formatCOP(r.closing)}</td>
          </tr>
        ))}
        <tr className="t font-semibold">
          <td className={td} />
          <td className={td}>Totales</td>
          <td className={tdn}>{formatCOP(data.totalOpening)}</td>
          <td className={tdn}>{formatCOP(data.totalIncreases)}</td>
          <td className={tdn}>{formatCOP(data.totalDecreases)}</td>
          <td className={tdn}>{formatCOP(data.totalClosing)}</td>
        </tr>
        <tr>
          <td className={td} />
          <td className={td}>{data.resultAlreadyInEquity ? "Resultado del periodo (ya incluido por el cierre anual)" : "Resultado del periodo"}</td>
          <td className={tdn} />
          <td className={tdn} />
          <td className={tdn} />
          <td className={tdn}>{formatCOP(data.periodResult)}</td>
        </tr>
        <tr className="t font-semibold">
          <td className={td} />
          <td className={td}>Patrimonio total</td>
          <td className={tdn} />
          <td className={tdn} />
          <td className={tdn} />
          <td className={tdn}>{formatCOP(data.totalEquityWithResult)}</td>
        </tr>
      </tbody>
    </table>
  );
}
