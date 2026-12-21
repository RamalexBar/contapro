import { useState } from "react";
import { formatCOP } from "@erp/shared-utils";
import type { DashboardMetrics } from "@erp/shared-types";

type Indicators = DashboardMetrics["indicators"];
type MonthRow = Indicators["months"][number];

const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const monthName = (key: string) => MONTH_NAMES[Number(key.slice(5, 7)) - 1] ?? key;

/** Colores validados para daltonismo (scripts/validate_palette.js del skill dataviz): azul de la marca y naranja. */
const BLUE = "#2563eb";
const ORANGE = "#ea580c";

/** Eje en millones/miles para que las etiquetas quepan ("90 M", "500 mil"). */
function shortCOP(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toLocaleString("es-CO", { maximumFractionDigits: 1 })} M`;
  if (value >= 1_000) return `${(value / 1_000).toLocaleString("es-CO", { maximumFractionDigits: 0 })} mil`;
  return value.toLocaleString("es-CO");
}

/** Tope "redondo" del eje (1, 2, 4, 6 u 8 por potencia de 10): partido en 4 da marcas redondas (0,5 M, 1 M, 1,5 M...). */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 4, 6, 8, 10]) if (step * pow >= max) return step * pow;
  return 10 * pow;
}

interface Series {
  key: "sales" | "purchases" | "expenses";
  label: string;
  color: string;
}

/** Barras verticales por mes (una o dos series lado a lado), con lineas guia suaves y el valor al pasar el mouse. */
function MonthlyBars({ months, series }: { months: MonthRow[]; series: Series[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = niceMax(Math.max(0, ...months.flatMap((m) => series.map((s) => m[s.key]))));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const H = 180;

  return (
    <div className="relative">
      <div className="flex">
        {/* Eje Y */}
        <div className="relative mr-2 w-14 shrink-0" style={{ height: H }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2 text-[11px] text-slate-400" style={{ top: H - (t / top) * H }}>
              {shortCOP(t)}
            </span>
          ))}
        </div>
        <div className="relative flex-1" style={{ height: H }}>
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-slate-300" : "border-slate-100"}`} style={{ top: H - (t / top) * H }} />
          ))}
          <div className="absolute inset-0 flex">
            {months.map((m, i) => (
              <div
                key={m.month}
                className={`relative flex flex-1 items-end justify-center gap-[2px] rounded-t ${hover === i ? "bg-slate-100/70" : ""}`}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                {series.map((s) => (
                  <div
                    key={s.key}
                    className="w-full max-w-[28px] rounded-t"
                    style={{ height: m[s.key] > 0 ? Math.max(2, (m[s.key] / top) * H) : 0, backgroundColor: s.color }}
                  />
                ))}
                {hover === i && (
                  <div className="pointer-events-none absolute bottom-full z-10 mb-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
                    <p className="mb-1 font-semibold text-slate-800">{monthName(m.month)}</p>
                    {series.map((s) => (
                      <p key={s.key} className="flex items-center gap-1.5 text-slate-600">
                        <span className="inline-block h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
                        {s.label}: <span className="font-medium text-slate-900">{formatCOP(m[s.key])}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* Eje X */}
      <div className="ml-16 mt-1 flex">
        {months.map((m) => (
          <span key={m.month} className="flex-1 text-center text-[11px] text-slate-500">
            {monthName(m.month)}
          </span>
        ))}
      </div>
    </div>
  );
}

function ChartCard({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5">
      <h3 className="mb-4 text-base font-semibold text-slate-800">{title}</h3>
      {children}
      {footer && <div className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600">{footer}</div>}
    </div>
  );
}

/**
 * Pestana «Indicadores» del Inicio, como la de Siigo: ventas y compras/gastos de los ultimos 6 meses
 * y los 5 productos o servicios mas vendidos. Valores antes de IVA.
 */
export function IndicatorsPanel({ indicators }: { indicators: Indicators }) {
  const { months, topProducts } = indicators;
  const sum = (key: Series["key"]) => months.reduce((acc, m) => acc + m[key], 0);
  const topMax = Math.max(1, ...topProducts.map((p) => p.total));

  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">Últimos 6 meses, valores antes de IVA. Pase el mouse por una barra para ver el valor.</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Ventas" footer={<>Total del semestre: <b className="text-slate-900">{formatCOP(sum("sales"))}</b></>}>
          <MonthlyBars months={months} series={[{ key: "sales", label: "Ventas", color: BLUE }]} />
        </ChartCard>
        <ChartCard
          title="Compras y gastos"
          footer={
            <>
              Compras: <b className="text-slate-900">{formatCOP(sum("purchases"))}</b> · Gastos: <b className="text-slate-900">{formatCOP(sum("expenses"))}</b>
            </>
          }
        >
          <div className="mb-4 flex gap-4 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: BLUE }} /> Compras
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: ORANGE }} /> Gastos
            </span>
          </div>
          <MonthlyBars
            months={months}
            series={[
              { key: "purchases", label: "Compras", color: BLUE },
              { key: "expenses", label: "Gastos", color: ORANGE },
            ]}
          />
        </ChartCard>
      </div>

      <ChartCard title="Top 5: productos y servicios más vendidos">
        {topProducts.length === 0 ? (
          <p className="text-sm text-slate-500">Todavía no hay ventas en estos 6 meses.</p>
        ) : (
          <ul className="space-y-3">
            {topProducts.map((p) => (
              <li key={p.name} title={`${p.name}: ${formatCOP(p.total)}`}>
                <div className="mb-1 flex justify-between gap-3 text-sm">
                  <span className="truncate text-slate-700">{p.name}</span>
                  <span className="shrink-0 font-medium text-slate-900">{formatCOP(p.total)}</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100">
                  <div className="h-2 rounded-full" style={{ width: `${(p.total / topMax) * 100}%`, backgroundColor: BLUE }} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </ChartCard>

      {/* Los mismos numeros en tabla (para quien no lee bien las graficas o quiere copiarlos). */}
      <details className="rounded-lg border border-slate-200 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium text-brand-600">Ver en tabla</summary>
        <table className="mt-3 w-full">
          <thead className="bg-slate-100 text-left text-xs font-semibold text-slate-600">
            <tr>
              <th className="px-3 py-2">Mes</th>
              <th className="px-3 py-2 text-right">Ventas</th>
              <th className="px-3 py-2 text-right">Compras</th>
              <th className="px-3 py-2 text-right">Gastos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {months.map((m) => (
              <tr key={m.month}>
                <td className="px-3 py-2">
                  {monthName(m.month)} {m.month.slice(0, 4)}
                </td>
                <td className="px-3 py-2 text-right">{formatCOP(m.sales)}</td>
                <td className="px-3 py-2 text-right">{formatCOP(m.purchases)}</td>
                <td className="px-3 py-2 text-right">{formatCOP(m.expenses)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
