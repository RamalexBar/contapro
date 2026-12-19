import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { PageHeader } from "../../../components/ui/PageHeader";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { ThirdPartyStatementDrawer, type StatementParty } from "../../accounting/components/ThirdPartyStatementDrawer";
import { LedgerReceivablesCard } from "../components/LedgerReceivablesCard";
import { listReceivablesAsOf, type ReceivableAsOfRow } from "../api/collections.api";

const AGING = [
  { key: "current", label: "Al día", test: (d: number) => d === 0 },
  { key: "1-30", label: "1 a 30 días", test: (d: number) => d >= 1 && d <= 30 },
  { key: "31-60", label: "31 a 60 días", test: (d: number) => d >= 31 && d <= 60 },
  { key: "61-90", label: "61 a 90 días", test: (d: number) => d >= 61 && d <= 90 },
  { key: "90+", label: "Más de 90 días", test: (d: number) => d > 90 },
] as const;
const agingOf = (d: number) => AGING.find((a) => a.test(d))!;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

/**
 * Cartera a una fecha de corte (como en Siigo, "Cartera por edades a una fecha"): lo que cada
 * cliente debia ese dia, factura por factura, con su mora a esa fecha. Abajo, el saldo de la 1305
 * por tercero a la misma fecha (incluye la cartera importada de Siigo, que no tiene facturas aqui).
 */
export function ReceivablesAsOfPage() {
  const [date, setDate] = useState(today());
  const [statementFor, setStatementFor] = useState<StatementParty | null>(null);
  const canReadAccounting = useAuthStore((s) => s.hasPermission("accounting.read"));
  const { data, isLoading, error } = useQuery({
    queryKey: ["receivables-as-of", date],
    queryFn: () => listReceivablesAsOf(date),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const rows = data?.data ?? [];
  const total = rows.reduce((s, r) => s + r.balance, 0);
  const byCustomer = new Map<string, ReceivableAsOfRow[]>();
  for (const r of [...rows].sort((a, b) => a.customerName.localeCompare(b.customerName) || b.daysOverdue - a.daysOverdue)) {
    byCustomer.set(r.customerId, [...(byCustomer.get(r.customerId) ?? []), r]);
  }

  function exportExcel() {
    return downloadWorkbook(
      `cartera-al-${date}.xlsx`,
      "Cartera",
      [
        [`Cartera por edades al ${date}`],
        [],
        ["Cliente", "NIT/CC", "Documento", "Fecha", "Vence", "Valor", "Abonado al corte", "Saldo al corte", "Días de mora", "Edad"],
        ...rows.map((r) => [r.customerName, r.customerDocument, r.documentLabel, r.issueDate, r.dueDate, r.amount, r.paid, r.balance, r.daysOverdue, agingOf(r.daysOverdue).label]),
        ["", "", "", "", "", "", "Total", total],
      ],
      [34, 14, 16, 12, 12, 14, 16, 16, 12, 16]
    );
  }

  return (
    <AppLayout>
      <PageHeader
        title="Cartera a fecha de corte"
        subtitle="Lo que cada cliente debía en una fecha, con los días de mora a ese día"
        actions={
          rows.length > 0 && (
            <Button variant="secondary" onClick={() => void exportExcel()}>
              <Download size={16} className="text-success-700" aria-hidden="true" /> Descargar Excel
            </Button>
          )
        }
      />
      <Card className="mb-4">
        <div className="flex flex-wrap items-end gap-4">
          <Input label="Fecha de corte" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          {AGING.map((a) => (
            <div key={a.key} className="text-sm">
              <div className="text-xs text-slate-500">{a.label}</div>
              <div className="font-semibold tabular-nums">{formatCOP(rows.filter((r) => a.test(r.daysOverdue)).reduce((s, r) => s + r.balance, 0))}</div>
            </div>
          ))}
          <div className="text-sm">
            <div className="text-xs text-slate-500">Total</div>
            <div className="font-semibold tabular-nums">{formatCOP(total)}</div>
          </div>
        </div>
      </Card>

      {error && <Alert tone="danger">{(error as Error).message}</Alert>}
      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <EmptyState title="Sin cartera a esa fecha" description="Ninguna factura con cuenta por cobrar tenía saldo pendiente ese día." />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Documento</Th>
                <Th>Fecha</Th>
                <Th>Vence</Th>
                <Th className="text-right">Valor</Th>
                <Th className="text-right">Abonado al corte</Th>
                <Th className="text-right">Saldo al corte</Th>
                <Th>Mora</Th>
              </tr>
            </TableHead>
            <TableBody>
              {[...byCustomer.values()].map((list) => (
                <Fragment key={list[0]!.customerId}>
                  <tr className="bg-slate-50">
                    <td colSpan={5} className="px-4 py-2 text-sm font-semibold text-slate-900">
                      {list[0]!.customerName} <span className="font-normal text-slate-500">{list[0]!.customerDocument}</span>
                    </td>
                    <td className="px-4 py-2 text-right text-sm font-semibold tabular-nums">{formatCOP(list.reduce((s, r) => s + r.balance, 0))}</td>
                    <td />
                  </tr>
                  {list.map((r) => (
                    <TableRow key={r.id}>
                      <Td>{r.documentLabel}</Td>
                      <Td className="whitespace-nowrap">{r.issueDate}</Td>
                      <Td className="whitespace-nowrap">{r.dueDate}</Td>
                      <Td className="text-right tabular-nums">{formatCOP(r.amount)}</Td>
                      <Td className="text-right tabular-nums">{formatCOP(r.paid)}</Td>
                      <Td className="text-right font-medium tabular-nums">{formatCOP(r.balance)}</Td>
                      <Td className={r.daysOverdue > 0 ? "text-danger-700" : ""}>{r.daysOverdue > 0 ? `${r.daysOverdue} días` : "Al día"}</Td>
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {canReadAccounting && (
        <LedgerReceivablesCard
          asOf={date}
          openReceivables={rows.map((r) => ({ document: r.customerDocument.replace(/\D/g, ""), balance: r.balance }))}
          onStatement={setStatementFor}
        />
      )}
      <ThirdPartyStatementDrawer party={statementFor} onClose={() => setStatementFor(null)} />
    </AppLayout>
  );
}
