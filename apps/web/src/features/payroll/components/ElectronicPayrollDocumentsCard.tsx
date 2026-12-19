import { useMemo, useState } from "react";
import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Spinner } from "../../../components/ui/Spinner";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { getPayroll, issueElectronicPayroll, type PayrollRecord } from "../api/payroll.api";

export const MONTH_NAMES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

interface EmployeeLite {
  id: string;
  firstName: string;
  lastName: string;
  documentNumber: string;
}

type DianState = { label: string; tone: "success" | "warning" | "danger" | "neutral" };

/**
 * «Documentos electrónicos» de Nómina, con los mismos nombres de Siigo: se elige el periodo de nómina (mes), se ve un
 * documento por empleado (la nómina electrónica es mensual y suma las dos quincenas) y se generan/envían a la DIAN.
 */
export function ElectronicPayrollDocumentsCard({
  payrolls,
  employees,
  canIssue,
}: {
  payrolls: PayrollRecord[];
  employees: EmployeeLite[];
  canIssue: boolean;
}) {
  const queryClient = useQueryClient();
  const closed = payrolls.filter((p) => p.status === "APPROVED" || p.status === "PAID");
  const periods = useMemo(() => {
    const keys = [...new Set(closed.map((p) => `${p.year}-${String(p.month).padStart(2, "0")}`))];
    return keys.sort().reverse();
  }, [closed]);
  const [period, setPeriod] = useState<string>("");
  const selected = period || periods[0] || "";
  const [year, month] = selected.split("-").map(Number);
  const monthPayrolls = payrolls.filter((p) => p.year === year && p.month === month).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const pendingApproval = monthPayrolls.filter((p) => p.status !== "APPROVED" && p.status !== "PAID");
  const [search, setSearch] = useState("");

  const details = useQueries({
    queries: monthPayrolls.map((p) => ({ queryKey: ["payroll", p.id], queryFn: () => getPayroll(p.id) })),
  });
  const loading = details.some((d) => d.isLoading);

  const rows = useMemo(() => {
    const byEmployee = new Map<string, { employeeId: string; net: number; doc: { fullNumber: string; status: string; adjustmentNumber: string | null } | null }>();
    for (const q of details) {
      for (const d of q.data?.details ?? []) {
        const row = byEmployee.get(d.employeeId) ?? { employeeId: d.employeeId, net: 0, doc: null };
        row.net += d.netPay;
        if (d.electronicPayroll) row.doc = d.electronicPayroll;
        byEmployee.set(d.employeeId, row);
      }
    }
    const employeeById = new Map(employees.map((e) => [e.id, e]));
    return [...byEmployee.values()]
      .map((r) => {
        const e = employeeById.get(r.employeeId);
        return { ...r, name: e ? `${e.firstName} ${e.lastName}` : r.employeeId, document: e?.documentNumber ?? "" };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [details, employees]);

  const term = search.trim().toLowerCase();
  const shown = rows.filter((r) => !term || `${r.name} ${r.document}`.toLowerCase().includes(term));

  const issueMutation = useMutation({
    mutationFn: () => issueElectronicPayroll(monthPayrolls[monthPayrolls.length - 1]!.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["payroll"] }),
  });

  function dianState(doc: (typeof rows)[number]["doc"]): DianState {
    if (!doc) return { label: "Sin generar", tone: "neutral" };
    if (doc.adjustmentNumber) return { label: `Eliminada (${doc.adjustmentNumber})`, tone: "danger" };
    if (doc.status === "ACCEPTED") return { label: "Aceptado DIAN", tone: "success" };
    if (doc.status === "REJECTED") return { label: "Rechazado", tone: "danger" };
    return { label: "Pendiente", tone: "warning" };
  }

  const pending = rows.filter((r) => !r.doc || (r.doc.status !== "ACCEPTED" && !r.doc.adjustmentNumber)).length;

  return (
    <Card noPadding>
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 p-4">
        <label className="text-sm font-medium text-slate-700">
          Periodo de nómina
          <Select className="mt-1 w-48" value={selected} onChange={(e) => setPeriod(e.target.value)} disabled={periods.length === 0}>
            {periods.map((p) => {
              const [y, m] = p.split("-").map(Number);
              return (
                <option key={p} value={p}>
                  {MONTH_NAMES[m! - 1]} {y}
                </option>
              );
            })}
          </Select>
        </label>
        <div className="min-w-[14rem] flex-1">
          <Input label="Buscar por Nombre/identificación" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {canIssue && (
          <Button
            disabled={monthPayrolls.length === 0 || pendingApproval.length > 0 || pending === 0}
            loading={issueMutation.isPending}
            onClick={() => issueMutation.mutate()}
            title="Genera la nómina electrónica del mes de cada empleado y la envía a la DIAN"
          >
            Generar y enviar a la DIAN{pending > 0 ? ` (${pending})` : ""}
          </Button>
        )}
      </div>

      <div className="space-y-2 px-4 pt-3">
        {periods.length === 0 && <Alert tone="info">Todavía no hay nóminas aprobadas: la nómina electrónica se genera después de aprobar la nómina del mes.</Alert>}
        {pendingApproval.length > 0 && (
          <Alert tone="warning">La nómina electrónica es mensual: apruebe primero todas las nóminas del mes (las dos quincenas) en «Nóminas».</Alert>
        )}
        {issueMutation.isError && <Alert tone="danger">{(issueMutation.error as Error).message}</Alert>}
        {issueMutation.data && (
          <Alert tone={issueMutation.data.failed > 0 || !issueMutation.data.monthComplete ? "warning" : "success"}>
            {!issueMutation.data.monthComplete
              ? "Falta aprobar alguna nómina del mes."
              : `${issueMutation.data.sent} enviado(s), ${issueMutation.data.alreadyAccepted} ya aceptado(s), ${issueMutation.data.failed} con error${issueMutation.data.failed > 0 ? " (el motivo está en Auditoría)" : ""}.`}
          </Alert>
        )}
      </div>

      {loading ? (
        <Spinner />
      ) : shown.length === 0 ? (
        periods.length > 0 && <p className="px-4 py-8 text-center text-sm text-slate-600">No hay empleados liquidados en este periodo.</p>
      ) : (
        <Table>
          <TableHead>
            <tr>
              <Th>Empleado</Th>
              <Th>Identificación</Th>
              <Th>No.</Th>
              <Th className="text-right">Neto a pagar</Th>
              <Th>Estado (DIAN)</Th>
            </tr>
          </TableHead>
          <TableBody>
            {shown.map((r) => {
              const state = dianState(r.doc);
              return (
                <TableRow key={r.employeeId}>
                  <Td className="font-medium text-slate-900">{r.name}</Td>
                  <Td className="tabular-nums text-slate-600">{r.document}</Td>
                  <Td className="whitespace-nowrap">{r.doc?.fullNumber ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(r.net)}</Td>
                  <Td>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </Td>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {shown.length > 0 && (
        <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
          Para eliminar un documento ante la DIAN: Nóminas → Ver detalle de la quincena → «Eliminar ante la DIAN».
        </p>
      )}
    </Card>
  );
}
