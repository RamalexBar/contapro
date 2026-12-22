import { Fragment, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronRight, Lock, Trash2, UserMinus } from "lucide-react";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { listEmployees, type EmployeeRecord } from "../../employees/api/employee.api";
import {
  addPayrollNovelty,
  approvePayroll,
  calculatePayroll,
  getPayroll,
  listPayrollNovelties,
  removePayrollNovelty,
  changePayrollEmployees,
  type PayrollDetail,
  type PayrollHourKind,
  type PayrollNoveltyInput,
  type PayrollNoveltyView,
} from "../api/payroll.api";
import { DEDUCTION_LABELS, EARNING_LABELS, HOUR_KIND_LABELS, PAYROLL_STATUS_LABEL, payrollName } from "../lib/payroll-labels";

/**
 * «Liquidar nomina» como en Siigo: una fila por empleado con sus valores, y al abrirla se ven los
 * devengos y deducciones y se registran las novedades (horas extra, vacaciones, incapacidades,
 * licencias, ausencias, bonificaciones y otras deducciones) sin salir de la nomina. Cada novedad
 * recalcula la nomina al momento.
 */

type NoveltyKind = PayrollNoveltyInput["kind"];

const NOVELTY_KIND_LABELS: Record<NoveltyKind, string> = {
  HOURS: "Horas extra y recargos",
  VACATION: "Vacaciones",
  SICK_LEAVE: "Incapacidad",
  LEAVE: "Licencia",
  ABSENCE: "Ausencia no remunerada",
  BONUS: "Bonificación no salarial",
  DEDUCTION: "Otra deducción (préstamo, anticipo…)",
};

const SICK_TYPE_LABELS: Record<string, string> = {
  GENERAL: "Enfermedad general",
  LABOR_ARL: "Accidente o enfermedad laboral (ARL)",
  MATERNITY: "Maternidad",
};

const LEAVE_TYPE_LABELS: Record<string, string> = {
  PERSONAL: "Personal",
  BEREAVEMENT: "Luto",
  PATERNITY: "Paternidad",
  MATERNITY: "Maternidad",
  OTHER: "Otra",
};

const HOUR_CODES = new Set(["OVERTIME_DAY", "OVERTIME_NIGHT", "NIGHT_SURCHARGE", "SUNDAY_SURCHARGE"]);

function fullName(e: EmployeeRecord | undefined): string {
  if (!e) return "";
  return [e.firstName, e.middleName, e.lastName, e.secondLastName].filter(Boolean).join(" ");
}

function itemAmount(detail: PayrollDetail | undefined, codes: Set<string> | string): number {
  if (!detail) return 0;
  return detail.items
    .filter((i) => (typeof codes === "string" ? i.conceptCode === codes : codes.has(i.conceptCode)))
    .reduce((s, i) => s + Number(i.amount), 0);
}

function itemQty(detail: PayrollDetail | undefined, code: string): number {
  return Number(detail?.items.find((i) => i.conceptCode === code)?.quantity ?? 0);
}

/** Texto corto de una novedad, para la lista y los chips. */
function noveltyText(n: PayrollNoveltyView): string {
  const range = n.startDate && n.endDate && n.startDate !== n.endDate ? ` ${n.startDate} a ${n.endDate}` : n.startDate ? ` ${n.startDate}` : "";
  switch (n.source) {
    case "HOURS":
      return `${HOUR_KIND_LABELS[n.type ?? ""] ?? n.type}: ${n.quantity} h`;
    case "VACATION":
      return `Vacaciones${range} (${n.quantity} días hábiles)`;
    case "SICK_LEAVE":
      return `Incapacidad ${SICK_TYPE_LABELS[n.type ?? ""]?.toLowerCase() ?? ""}${range}`;
    case "LEAVE":
      return `Licencia ${LEAVE_TYPE_LABELS[n.type ?? ""]?.toLowerCase() ?? ""} (${n.description?.toLowerCase()})${range}`;
    case "ABSENCE":
      return `Ausencia${n.type === "JUSTIFIED" ? " justificada" : " no remunerada"}${range}${n.description ? ` — ${n.description}` : ""}`;
    case "BONUS":
      return `Bonificación no salarial: ${n.description} ${formatCOP(n.amount ?? 0)}`;
    case "DEDUCTION":
      return `${n.type === "ONE_TIME" ? "Deducción" : n.type === "GARNISHMENT" ? "Embargo" : "Libranza"}: ${n.description} ${formatCOP(n.amount ?? 0)}`;
  }
}

const CHIP_LABEL: Record<NoveltyKind, string> = {
  HOURS: "HE",
  VACATION: "Vac",
  SICK_LEAVE: "Incap",
  LEAVE: "Lic",
  ABSENCE: "Aus",
  BONUS: "Bonif",
  DEDUCTION: "Desc",
};

export function PayrollLiquidationPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const [confirmDialog, confirm] = useConfirm();
  const canCalculate = useAuthStore((s) => s.hasPermission("payroll.calculate"));
  const canApprove = useAuthStore((s) => s.hasPermission("payroll.approve"));
  const [openId, setOpenId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const { data: payroll, isLoading } = useQuery({ queryKey: ["payroll", id], queryFn: () => getPayroll(id), enabled: !!id });
  const { data: novelties } = useQuery({ queryKey: ["payroll-novelties", id], queryFn: () => listPayrollNovelties(id), enabled: !!id });
  const { data: employees } = useQuery({ queryKey: ["employees"], queryFn: () => listEmployees() });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["payroll", id] });
    queryClient.invalidateQueries({ queryKey: ["payroll-novelties", id] });
    queryClient.invalidateQueries({ queryKey: ["payrolls"] });
  };
  const calculateMutation = useMutation({ mutationFn: () => calculatePayroll(id), onSuccess: refresh });
  // «+ Agregar empleado» / «Quitar de esta nómina» (como Siigo).
  const employeesMutation = useMutation({
    mutationFn: (v: { action: "ADD" | "REMOVE"; employeeId: string }) => changePayrollEmployees(id, v.action, v.employeeId),
    onSuccess: refresh,
  });
  const approveMutation = useMutation({ mutationFn: () => approvePayroll(id), onSuccess: refresh });

  const employeeById = useMemo(() => new Map((employees?.data ?? []).map((e) => [e.id, e])), [employees]);
  const noveltiesByEmployee = useMemo(() => {
    const map = new Map<string, PayrollNoveltyView[]>();
    for (const n of novelties?.data ?? []) map.set(n.employeeId, [...(map.get(n.employeeId) ?? []), n]);
    return map;
  }, [novelties]);

  if (isLoading || !payroll) {
    return (
      <AppLayout>
        <Spinner />
      </AppLayout>
    );
  }

  const editable = payroll.entryMode !== "PAID_ENTRY" && (payroll.status === "DRAFT" || payroll.status === "CALCULATED");
  const term = search.trim().toLowerCase();
  const details = payroll.details.filter((d) => {
    if (!term) return true;
    const e = employeeById.get(d.employeeId);
    return fullName(e).toLowerCase().includes(term) || (e?.documentNumber ?? "").includes(term);
  });
  const totals = payroll.details.reduce(
    (t, d) => ({
      gross: t.gross + Number(d.grossTotal),
      deductions: t.deductions + Number(d.totalDeductions),
      net: t.net + Number(d.netPay),
      cost: t.cost + Number(d.employerCostTotal),
    }),
    { gross: 0, deductions: 0, net: 0, cost: 0 }
  );

  return (
    <AppLayout>
      {confirmDialog}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link to="/payroll" className="mb-1 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-brand-600">
            <ArrowLeft size={12} aria-hidden="true" /> Mis nóminas
          </Link>
          <h1 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
            Liquidar nómina · {payrollName(payroll)}
            <Badge tone={payroll.status === "PAID" ? "success" : payroll.status === "DRAFT" ? "neutral" : "info"}>
              {PAYROLL_STATUS_LABEL[payroll.status] ?? payroll.status}
            </Badge>
          </h1>
          <p className="text-sm text-slate-500">
            Periodo {payroll.startDate.slice(0, 10)} a {payroll.endDate.slice(0, 10)}. Abra un empleado para ver su detalle y registrar sus
            novedades; la nómina se recalcula sola.
          </p>
        </div>
        <div className="flex gap-2">
          {canCalculate && editable && (
            <Button variant="secondary" onClick={() => calculateMutation.mutate()} loading={calculateMutation.isPending}>
              {payroll.status === "DRAFT" ? "Calcular" : "Recalcular"}
            </Button>
          )}
          {canApprove && payroll.status === "CALCULATED" && (
            <Button
              onClick={async () => {
                const ok = await confirm({
                  title: "¿Aprobar esta nómina?",
                  message: "Se contabiliza y queda lista para pagar y emitir la nómina electrónica. Para cambiarla después hay que reabrirla.",
                  confirmLabel: "Aprobar nómina",
                });
                if (ok) approveMutation.mutate();
              }}
              loading={approveMutation.isPending}
            >
              Aprobar nómina
            </Button>
          )}
        </div>
      </div>

      {(calculateMutation.error || approveMutation.error) && (
        <Alert tone="danger" className="mb-3">
          {((calculateMutation.error ?? approveMutation.error) as Error).message}
        </Alert>
      )}
      {!editable && (
        <Alert tone="info" className="mb-3">
          {payroll.entryMode === "PAID_ENTRY"
            ? "Es una nómina ya pagada (valores digitados): aquí solo se consulta."
            : "La nómina ya está aprobada: para cambiar novedades use «Editar (reabrir)» en Mis nóminas."}
        </Alert>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["Empleados", String(payroll.details.length)],
          ["Total devengado", formatCOP(totals.gross)],
          ["Total deducciones", formatCOP(totals.deductions)],
          ["Neto a pagar", formatCOP(totals.net)],
          ["Costo para la empresa", formatCOP(totals.cost)],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-base font-semibold tabular-nums text-slate-900">{value}</p>
          </div>
        ))}
      </div>

      <Card
        noPadding
        title="Empleados"
        actions={
          <div className="flex items-center gap-2">
            {editable && canCalculate && payroll.details.length > 0 && (() => {
              const inPayroll = new Set(payroll.details.map((d) => d.employeeId));
              const start = String(payroll.startDate).slice(0, 10);
              const end = String(payroll.endDate).slice(0, 10);
              const addable = (employees?.data ?? []).filter(
                (e) => !inPayroll.has(e.id) && e.hireDate.slice(0, 10) <= end && (!e.terminationDate || e.terminationDate.slice(0, 10) >= start)
              );
              return addable.length > 0 ? (
                <Select
                  aria-label="Agregar empleado"
                  value=""
                  disabled={employeesMutation.isPending}
                  onChange={(e) => e.target.value && employeesMutation.mutate({ action: "ADD", employeeId: e.target.value })}
                  className="w-52"
                >
                  <option value="">+ Agregar empleado</option>
                  {addable.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.firstName} {e.lastName}
                    </option>
                  ))}
                </Select>
              ) : null;
            })()}
            <Input placeholder="Buscar empleado o documento" value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" />
          </div>
        }
      >
        {employeesMutation.isError && (
          <Alert tone="danger" className="m-3">
            {(employeesMutation.error as Error).message}
          </Alert>
        )}
        {payroll.details.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">
            Esta nómina aún no está calculada. Oprima «Calcular» para traer a los empleados activos del periodo.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="w-8 px-2 py-2"></th>
                  <th className="px-2 py-2">Empleado</th>
                  <th className="px-2 py-2 text-right">Salario</th>
                  <th className="px-2 py-2 text-right">Días</th>
                  <th className="px-2 py-2 text-right">Extras y recargos</th>
                  <th className="px-2 py-2">Novedades</th>
                  <th className="px-2 py-2 text-right">Devengado</th>
                  <th className="px-2 py-2 text-right">Deducciones</th>
                  <th className="px-2 py-2 text-right">Neto a pagar</th>
                  {editable && canCalculate && <th className="w-8 px-2 py-2"></th>}
                </tr>
              </thead>
              <tbody>
                {details.map((detail) => {
                  const employee = employeeById.get(detail.employeeId);
                  const list = noveltiesByEmployee.get(detail.employeeId) ?? [];
                  const open = openId === detail.employeeId;
                  const chips = new Map<NoveltyKind, number>();
                  for (const n of list) chips.set(n.source, (chips.get(n.source) ?? 0) + 1);
                  return (
                    <Fragment key={detail.employeeId}>
                      <tr
                        className={`cursor-pointer border-t border-slate-100 hover:bg-brand-50/40 ${open ? "bg-brand-50/60" : ""}`}
                        onClick={() => setOpenId(open ? null : detail.employeeId)}
                      >
                        <td className="px-2 py-2 text-slate-400">{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</td>
                        <td className="px-2 py-2">
                          <p className="font-medium text-slate-900">{fullName(employee) || detail.employeeId}</p>
                          <p className="text-xs text-slate-500">
                            {employee?.documentType} {employee?.documentNumber} · {employee?.position}
                          </p>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatCOP(employee?.baseSalary ?? 0)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{itemQty(detail, "SALARY")}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatCOP(itemAmount(detail, HOUR_CODES))}</td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap gap-1">
                            {[...chips].map(([kind, count]) => (
                              <span key={kind} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
                                {CHIP_LABEL[kind]}
                                {count > 1 ? ` ×${count}` : ""}
                              </span>
                            ))}
                            {chips.size === 0 && <span className="text-xs text-slate-400">—</span>}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatCOP(detail.grossTotal)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatCOP(detail.totalDeductions)}</td>
                        <td className="px-2 py-2 text-right font-semibold tabular-nums text-slate-900">{formatCOP(detail.netPay)}</td>
                        {editable && canCalculate && (
                          <td className="px-2 py-2 text-right">
                            <button
                              type="button"
                              title="Quitar de esta nómina"
                              aria-label={`Quitar a ${fullName(employee)} de esta nómina`}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                              disabled={employeesMutation.isPending || payroll.details.length <= 1}
                              onClick={async (ev) => {
                                ev.stopPropagation();
                                const ok = await confirm({
                                  title: "¿Quitar de esta nómina?",
                                  message: `${fullName(employee)} no se liquida en este periodo ni se le emite nómina electrónica. Puede volver a agregarlo con «+ Agregar empleado».`,
                                  confirmLabel: "Quitar",
                                });
                                if (ok) employeesMutation.mutate({ action: "REMOVE", employeeId: detail.employeeId });
                              }}
                            >
                              <UserMinus size={16} />
                            </button>
                          </td>
                        )}
                      </tr>
                      {open && (
                        <tr className="border-t border-brand-100 bg-slate-50">
                          <td colSpan={editable && canCalculate ? 10 : 9} className="px-4 py-4">
                            <EmployeeLiquidationPanel
                              payrollId={id}
                              startDate={payroll.startDate.slice(0, 10)}
                              endDate={payroll.endDate.slice(0, 10)}
                              employeeId={detail.employeeId}
                              detail={detail}
                              novelties={list}
                              editable={editable && canCalculate}
                              onChanged={refresh}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </AppLayout>
  );
}

function EmployeeLiquidationPanel({
  payrollId,
  startDate,
  endDate,
  employeeId,
  detail,
  novelties,
  editable,
  onChanged,
}: {
  payrollId: string;
  startDate: string;
  endDate: string;
  employeeId: string;
  detail: PayrollDetail;
  novelties: PayrollNoveltyView[];
  editable: boolean;
  onChanged: () => void;
}) {
  const earnings = detail.items.filter((i) => EARNING_LABELS[i.conceptCode] && Number(i.amount) > 0);
  const deductions = detail.items.filter((i) => DEDUCTION_LABELS[i.conceptCode] && Number(i.amount) > 0);
  const unpaid = itemQty(detail, "UNPAID_LEAVE");

  const removeMutation = useMutation({
    mutationFn: (n: PayrollNoveltyView) => removePayrollNovelty(payrollId, n.source, n.id),
    onSuccess: onChanged,
  });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">Devengos</h3>
        <ConceptList items={earnings} labels={EARNING_LABELS} total={detail.grossTotal} totalLabel="Total devengado" />
        {unpaid > 0 && <p className="mt-2 text-xs text-slate-500">Días sin pago (licencia no remunerada o ausencia): {unpaid}</p>}
        <h3 className="mb-2 mt-4 text-xs font-semibold uppercase text-slate-500">Deducciones</h3>
        <ConceptList items={deductions} labels={DEDUCTION_LABELS} total={detail.totalDeductions} totalLabel="Total deducciones" />
        <div className="mt-3 flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold text-slate-900">
          <span>Neto a pagar</span>
          <span className="tabular-nums">{formatCOP(detail.netPay)}</span>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase text-slate-500">Novedades del periodo</h3>
        {novelties.length === 0 && <p className="text-sm text-slate-400">Sin novedades: se liquida el tiempo completo.</p>}
        <ul className="space-y-1.5">
          {novelties.map((n) => (
            <li key={`${n.source}-${n.id}`} className="flex items-start justify-between gap-2 rounded border border-slate-100 px-2 py-1.5 text-sm">
              <span className="text-slate-700">{noveltyText(n)}</span>
              {editable && !n.lockedReason ? (
                <button
                  type="button"
                  className="shrink-0 text-slate-400 hover:text-danger-600"
                  title="Quitar novedad"
                  aria-label={`Quitar ${noveltyText(n)}`}
                  disabled={removeMutation.isPending}
                  onClick={() => removeMutation.mutate(n)}
                >
                  <Trash2 size={14} />
                </button>
              ) : (
                n.lockedReason && (
                  <span className="shrink-0 text-slate-300" title={n.lockedReason}>
                    <Lock size={14} aria-label={n.lockedReason} />
                  </span>
                )
              )}
            </li>
          ))}
        </ul>
        {removeMutation.error && (
          <Alert tone="danger" className="mt-2">
            {(removeMutation.error as Error).message}
          </Alert>
        )}
        <p className="mt-3 text-xs text-slate-400">
          También entran aquí las vacaciones, incapacidades y permisos aprobados en Horarios, las horas marcadas en el reloj y las comisiones
          del mes.
        </p>
      </div>

      {editable ? (
        <AddNoveltyForm payrollId={payrollId} employeeId={employeeId} startDate={startDate} endDate={endDate} onAdded={onChanged} />
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 p-3 text-sm text-slate-400">
          Esta nómina no se puede modificar en este estado.
        </div>
      )}
    </div>
  );
}

function ConceptList({
  items,
  labels,
  total,
  totalLabel,
}: {
  items: PayrollDetail["items"];
  labels: Record<string, string>;
  total: number;
  totalLabel: string;
}) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {items.map((i) => (
          <tr key={i.id}>
            <td className="py-0.5 text-slate-700">
              {labels[i.conceptCode]}
              {i.quantity != null && Number(i.quantity) > 0 && !["HEALTH_EMPLOYEE", "PENSION_EMPLOYEE", "SOLIDARITY_FUND"].includes(i.conceptCode) && (
                <span className="text-xs text-slate-400">
                  {" "}
                  ({Number(i.quantity)} {["OVERTIME_DAY", "OVERTIME_NIGHT", "NIGHT_SURCHARGE", "SUNDAY_SURCHARGE"].includes(i.conceptCode) ? "h" : "d"})
                </span>
              )}
            </td>
            <td className="py-0.5 text-right tabular-nums">{formatCOP(i.amount)}</td>
          </tr>
        ))}
        <tr className="border-t border-slate-100 font-medium">
          <td className="pt-1 text-slate-600">{totalLabel}</td>
          <td className="pt-1 text-right tabular-nums">{formatCOP(total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function AddNoveltyForm({
  payrollId,
  employeeId,
  startDate,
  endDate,
  onAdded,
}: {
  payrollId: string;
  employeeId: string;
  startDate: string;
  endDate: string;
  onAdded: () => void;
}) {
  const [kind, setKind] = useState<NoveltyKind>("HOURS");
  const [hourKind, setHourKind] = useState<PayrollHourKind>("OVERTIME_DAY");
  const [hours, setHours] = useState("");
  const [from, setFrom] = useState(startDate);
  const [to, setTo] = useState(startDate);
  const [sickType, setSickType] = useState<"GENERAL" | "LABOR_ARL" | "MATERNITY">("GENERAL");
  const [leaveType, setLeaveType] = useState<"PERSONAL" | "PATERNITY" | "MATERNITY" | "BEREAVEMENT" | "OTHER">("PERSONAL");
  const [paid, setPaid] = useState(false);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [done, setDone] = useState<string | null>(null);

  function payload(): PayrollNoveltyInput {
    switch (kind) {
      case "HOURS":
        return { kind, employeeId, hourKind, hours: Number(hours) };
      case "VACATION":
        return { kind, employeeId, startDate: from, endDate: to };
      case "SICK_LEAVE":
        return { kind, employeeId, startDate: from, endDate: to, type: sickType };
      case "LEAVE":
        return { kind, employeeId, startDate: from, endDate: to, type: leaveType, paid };
      case "ABSENCE":
        return { kind, employeeId, date: from, reason: description.trim() || undefined };
      case "BONUS":
      case "DEDUCTION":
        return { kind, employeeId, amount: Number(amount), description: description.trim() };
    }
  }

  const addMutation = useMutation({
    mutationFn: () => addPayrollNovelty(payrollId, payload()),
    onSuccess: () => {
      setDone(`${NOVELTY_KIND_LABELS[kind]} registrada y nómina recalculada.`);
      setHours("");
      setAmount("");
      setDescription("");
      onAdded();
    },
  });

  const usesRange = kind === "VACATION" || kind === "SICK_LEAVE" || kind === "LEAVE";
  const usesAmount = kind === "BONUS" || kind === "DEDUCTION";
  const valid =
    kind === "HOURS"
      ? Number(hours) > 0
      : usesAmount
        ? Number(amount) > 0 && description.trim().length > 0
        : usesRange
          ? !!from && !!to && to >= from
          : !!from;

  return (
    <form
      className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setDone(null);
        if (valid) addMutation.mutate();
      }}
    >
      <h3 className="text-xs font-semibold uppercase text-slate-500">Agregar novedad</h3>
      <Select label="Tipo de novedad" value={kind} onChange={(e) => setKind(e.target.value as NoveltyKind)}>
        {(Object.keys(NOVELTY_KIND_LABELS) as NoveltyKind[]).map((k) => (
          <option key={k} value={k}>
            {NOVELTY_KIND_LABELS[k]}
          </option>
        ))}
      </Select>

      {kind === "HOURS" && (
        <>
          <Select label="Clase de hora" value={hourKind} onChange={(e) => setHourKind(e.target.value as PayrollHourKind)}>
            {Object.entries(HOUR_KIND_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
          <Input label="Cantidad de horas" type="number" min="0" step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} />
        </>
      )}

      {kind === "SICK_LEAVE" && (
        <Select label="Origen" value={sickType} onChange={(e) => setSickType(e.target.value as typeof sickType)}>
          {Object.entries(SICK_TYPE_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </Select>
      )}
      {kind === "LEAVE" && (
        <>
          <Select label="Clase de licencia" value={leaveType} onChange={(e) => setLeaveType(e.target.value as typeof leaveType)}>
            {Object.entries(LEAVE_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </Select>
          {leaveType !== "PATERNITY" && leaveType !== "MATERNITY" && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
              Remunerada (se paga como día trabajado)
            </label>
          )}
        </>
      )}

      {(usesRange || kind === "ABSENCE") && (
        <div className="grid grid-cols-2 gap-2">
          <Input
            label={kind === "ABSENCE" ? "Fecha" : "Desde"}
            type="date"
            min={startDate}
            max={endDate}
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              if (to < e.target.value) setTo(e.target.value);
            }}
          />
          {usesRange && <Input label="Hasta" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} />}
        </div>
      )}

      {usesAmount && <Input label="Valor" type="number" min="0" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />}
      {(usesAmount || kind === "ABSENCE") && (
        <Input
          label={kind === "ABSENCE" ? "Motivo (opcional)" : "Concepto"}
          value={description}
          maxLength={200}
          placeholder={kind === "BONUS" ? "Ej: auxilio de rodamiento" : kind === "DEDUCTION" ? "Ej: anticipo de quincena" : ""}
          onChange={(e) => setDescription(e.target.value)}
        />
      )}
      {kind === "DEDUCTION" && <p className="text-xs text-slate-400">Se descuenta una sola vez, en esta nómina.</p>}
      {kind === "VACATION" && <p className="text-xs text-slate-400">Los días hábiles se cuentan solos (lunes a sábado sin festivos).</p>}

      {addMutation.error && <Alert tone="danger">{(addMutation.error as Error).message}</Alert>}
      {done && <Alert tone="success">{done}</Alert>}
      <Button type="submit" size="sm" disabled={!valid} loading={addMutation.isPending}>
        Agregar y recalcular
      </Button>
    </form>
  );
}
