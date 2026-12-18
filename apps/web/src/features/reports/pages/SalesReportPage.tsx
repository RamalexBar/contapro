import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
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
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { listAllBranches } from "../../inventory/api/branch.api";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { getSalesReport, type SalesGroupBy } from "../api/sales-report.api";

const TABS: { value: SalesGroupBy; label: string; column: string; detail?: string }[] = [
  { value: "customer", label: "Ventas por cliente", column: "Cliente", detail: "NIT / cédula" },
  { value: "product", label: "Ventas por producto", column: "Producto / servicio", detail: "Referencia" },
  { value: "seller", label: "Ventas por vendedor", column: "Vendedor" },
  { value: "month", label: "Comparativo por mes", column: "Mes" },
];

type Period = "month" | "last-month" | "quarter" | "year" | "custom";

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function periodRange(period: Exclude<Period, "custom">): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case "month":
      return { from: localDate(new Date(y, m, 1)), to: localDate(now) };
    case "last-month":
      return { from: localDate(new Date(y, m - 1, 1)), to: localDate(new Date(y, m, 0)) };
    case "quarter":
      return { from: localDate(new Date(y, m - 2, 1)), to: localDate(now) };
    case "year":
      return { from: localDate(new Date(y, 0, 1)), to: localDate(now) };
  }
}

const fmtQty = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 2 });

/** Informes de ventas como los de Siigo: por cliente, producto, vendedor y comparativo mes a mes. */
export function SalesReportPage() {
  const [params] = useSearchParams();
  const initialTab = params.get("by") as SalesGroupBy | null;
  const [groupBy, setGroupBy] = useState<SalesGroupBy>(initialTab && TABS.some((t) => t.value === initialTab) ? initialTab : "customer");
  const [period, setPeriod] = useState<Period>("month");
  const [range, setRange] = useState(periodRange("month"));
  const [branchId, setBranchId] = useState("");
  const canRead = useAuthStore((s) => s.hasPermission("sale.read"));
  const { data: branches } = useQuery({ queryKey: ["branches", "all"], queryFn: listAllBranches });

  // El comparativo por mes arranca en el año corrido: un solo mes no compara nada.
  const changeTab = (tab: SalesGroupBy) => {
    setGroupBy(tab);
    if (tab === "month" && (period === "month" || period === "last-month")) {
      setPeriod("year");
      setRange(periodRange("year"));
    }
  };

  const valid = !!range.from && !!range.to && range.from <= range.to;
  const { data, isLoading, error } = useQuery({
    queryKey: ["reports", "sales", range.from, range.to, groupBy, branchId],
    queryFn: () => getSalesReport({ from: range.from, to: range.to, groupBy, branchId: branchId || undefined }),
    enabled: canRead && valid,
  });

  const tab = TABS.find((t) => t.value === groupBy)!;
  const maxSubtotal = Math.max(1, ...(data?.rows.map((r) => r.subtotal) ?? [0]));

  const exportExcel = () => {
    if (!data) return;
    const rows: unknown[][] = [
      [`${tab.label} del ${range.from} al ${range.to}`],
      [],
      [tab.column, ...(tab.detail ? [tab.detail] : []), "Documentos", "Cantidad", "Subtotal (sin IVA)", "IVA", "Total", "Participación %"],
      ...data.rows.map((r) => [r.label, ...(tab.detail ? [r.detail ?? ""] : []), r.documents, r.quantity, r.subtotal, r.tax, r.total, r.share]),
      [],
      ["TOTAL", ...(tab.detail ? [""] : []), data.totals.documents, data.totals.quantity, data.totals.subtotal, data.totals.tax, data.totals.total, 100],
    ];
    void downloadWorkbook(`ventas-por-${groupBy}_${range.from}_${range.to}.xlsx`, "Ventas", rows, [40, ...(tab.detail ? [16] : []), 11, 10, 18, 15, 18, 13]);
  };

  if (!canRead) {
    return (
      <AppLayout>
        <h1 className="mb-4 text-lg font-semibold text-slate-900">Ventas</h1>
        <Alert tone="warning">Tu usuario no tiene permiso para ver los informes de ventas.</Alert>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Informes de ventas</h1>
      <ModuleTabs label="Informes de ventas" tabs={TABS} value={groupBy} onChange={changeTab} />
      <div className="space-y-4">
        <PageHeader
          title={tab.label}
          subtitle={data ? `${data.totals.documents} ${data.totals.documents === 1 ? "documento" : "documentos"} · subtotal ${formatCOP(data.totals.subtotal)}` : undefined}
          actions={
            <Button variant="secondary" onClick={exportExcel} disabled={!data || data.rows.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
          }
        />
        <Card>
          <div className="flex flex-wrap items-end gap-3">
            <Select
              label="Periodo"
              value={period}
              onChange={(e) => {
                const p = e.target.value as Period;
                setPeriod(p);
                if (p !== "custom") setRange(periodRange(p));
              }}
            >
              <option value="month">Este mes</option>
              <option value="last-month">Mes pasado</option>
              <option value="quarter">Últimos 3 meses</option>
              <option value="year">Este año</option>
              <option value="custom">Otro rango</option>
            </Select>
            <Input type="date" label="Desde" value={range.from} onChange={(e) => (setPeriod("custom"), setRange({ ...range, from: e.target.value }))} />
            <Input type="date" label="Hasta" value={range.to} onChange={(e) => (setPeriod("custom"), setRange({ ...range, to: e.target.value }))} />
            {(branches?.data.length ?? 0) > 1 && (
              <Select label="Sucursal" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">Todas</option>
                {branches?.data.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-600">
            Incluye las ventas del punto de venta y las facturas electrónicas aceptadas por la DIAN. Devoluciones, notas crédito y anulaciones
            restan en la fecha en que se hicieron. El historial traído de Siigo está en Contabilidad (balance de prueba por tercero).
          </p>
        </Card>

        {!valid && <Alert tone="warning">La fecha inicial debe ser anterior o igual a la final.</Alert>}
        {isLoading && <Spinner />}
        {error && <Alert tone="danger">{(error as Error).message}</Alert>}

        {data && (
          <Card noPadding>
            <Table>
              <TableHead>
                <tr>
                  <Th>{tab.column}</Th>
                  {tab.detail && <Th>{tab.detail}</Th>}
                  <Th className="text-right">Documentos</Th>
                  <Th className="text-right">Cantidad</Th>
                  <Th className="text-right">Subtotal</Th>
                  <Th className="text-right">IVA</Th>
                  <Th className="text-right">Total</Th>
                  <Th className="w-40">Participación</Th>
                </tr>
              </TableHead>
              <TableBody>
                {data.rows.length === 0 && (
                  <TableRow>
                    <Td colSpan={8} className="py-8 text-center text-slate-600">
                      No hubo ventas en el periodo.
                    </Td>
                  </TableRow>
                )}
                {data.rows.map((r) => (
                  <TableRow key={r.key}>
                    <Td className={`font-medium text-slate-900 ${groupBy === "month" ? "capitalize" : ""}`}>{r.label}</Td>
                    {tab.detail && <Td className="text-slate-600">{r.detail ?? "—"}</Td>}
                    <Td className="text-right tabular-nums">{r.documents}</Td>
                    <Td className="text-right tabular-nums">{fmtQty(r.quantity)}</Td>
                    <Td className={`text-right font-medium tabular-nums ${r.subtotal < 0 ? "text-danger-700" : "text-slate-900"}`}>{formatCOP(r.subtotal)}</Td>
                    <Td className="text-right tabular-nums text-slate-600">{formatCOP(r.tax)}</Td>
                    <Td className="text-right tabular-nums">{formatCOP(r.total)}</Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-brand-500"
                            style={{ width: `${Math.max(0, (r.subtotal / (groupBy === "month" ? maxSubtotal : Math.max(maxSubtotal, data.totals.subtotal))) * 100)}%` }}
                          />
                        </div>
                        <span className="w-12 text-right text-xs tabular-nums text-slate-600">{r.share.toLocaleString("es-CO")}%</span>
                      </div>
                    </Td>
                  </TableRow>
                ))}
                {data.rows.length > 0 && (
                  <TableRow className="bg-slate-50">
                    <Td className="font-semibold text-slate-900">Total</Td>
                    {tab.detail && <Td />}
                    <Td className="text-right font-semibold tabular-nums">{data.totals.documents}</Td>
                    <Td className="text-right font-semibold tabular-nums">{fmtQty(data.totals.quantity)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{formatCOP(data.totals.subtotal)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{formatCOP(data.totals.tax)}</Td>
                    <Td className="text-right font-semibold tabular-nums">{formatCOP(data.totals.total)}</Td>
                    <Td />
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}
