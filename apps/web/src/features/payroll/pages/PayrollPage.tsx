import { Fragment, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { ElectronicPayrollDocumentsCard, MONTH_NAMES } from "../components/ElectronicPayrollDocumentsCard";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { PayrollParametersCard } from "../components/PayrollParametersCard";
import { BenefitSettlementsCard } from "../components/BenefitSettlementsCard";
import { PayrollBonusesCard } from "../components/PayrollBonusesCard";
import { PaidPayrollCard } from "../components/PaidPayrollCard";
import { listEmployees } from "../../employees/api/employee.api";
import {
  approvePayroll,
  calculatePayroll,
  cancelPayrollDeduction,
  createPayroll,
  createPayrollDeduction,
  downloadPayslipPdf,
  getPayroll,
  listPayrollDeductions,
  listPayrollParameters,
  getPayrollSettings,
  updatePayrollSettings,
  listPayrolls,
  listPayslipWhatsAppDeliveries,
  payPayroll,
  issueElectronicPayroll,
  deleteElectronicPayroll,
  resendPayslipWhatsApp,
  type PayrollItem,
  type PayrollRecord,
  reopenPayroll,
  emailPayslips,
} from "../api/payroll.api";
import { downloadPayrollBankFile } from "../lib/payroll-bank-file";
import { PAYROLL_STATUS_LABEL, payrollName } from "../lib/payroll-labels";

type PayrollTab = "payrolls" | "employees" | "electronic" | "more";
const PAYROLL_TABS: PayrollTab[] = ["payrolls", "electronic", "more"];

const STATUS_LABEL = PAYROLL_STATUS_LABEL;

const DEDUCTION_TYPE_LABEL: Record<string, string> = {
  LOAN_DEDUCTION: "Libranza",
  GARNISHMENT: "Embargo",
};

const DEDUCTION_STATUS_LABEL: Record<string, string> = {
  ACTIVE: "Activa",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
};

const EMPTY_DEDUCTION_FORM = {
  employeeId: "",
  type: "LOAN_DEDUCTION" as "LOAN_DEDUCTION" | "GARNISHMENT",
  description: "",
  amountPerPeriod: "",
  totalAmount: "",
  startDate: "",
};


type PeriodPreset = "Q1" | "Q2" | "MONTH";

/** Fechas del periodo: en Colombia se paga normalmente el 15 y el ultimo dia del mes (28, 29, 30 o 31). */
function periodDates(year: number, month: number, preset: PeriodPreset) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ym = `${year}-${pad(month)}`;
  if (preset === "Q1") return { periodType: "BIWEEKLY" as const, startDate: `${ym}-01`, endDate: `${ym}-15` };
  if (preset === "Q2") return { periodType: "BIWEEKLY" as const, startDate: `${ym}-16`, endDate: `${ym}-${pad(lastDay)}` };
  return { periodType: "MONTHLY" as const, startDate: `${ym}-01`, endDate: `${ym}-${pad(lastDay)}` };
}

interface PayrollPeriodForm {
  year: number;
  month: number;
  preset: PeriodPreset;
  periodType: "MONTHLY" | "BIWEEKLY";
  startDate: string;
  endDate: string;
}

function emptyPayrollForm(): PayrollPeriodForm {
  const year = new Date().getFullYear();
  const month = new Date().getMonth() + 1;
  const preset: PeriodPreset = new Date().getDate() <= 15 ? "Q1" : "Q2";
  return { year, month, preset, ...periodDates(year, month, preset) };
}

/** Novedades del periodo de un empleado (vacaciones, incapacidades, licencias, dias sin pago), en dias. */
const NOVELTY_LABELS: Record<string, string> = {
  VACATION_PAY: "Vacaciones",
  SICK_LEAVE_EMPLOYER: "Incapacidad",
  SICK_LEAVE_EPS: "Incapacidad",
  WORK_INJURY_ARL: "Incap. laboral",
  MATERNITY_LEAVE: "Lic. maternidad",
  PATERNITY_LEAVE: "Lic. paternidad",
  UNPAID_LEAVE: "Sin pago",
};

function noveltySummary(items: PayrollItem[]): string {
  const days = new Map<string, number>();
  for (const item of items) {
    const label = NOVELTY_LABELS[item.conceptCode];
    if (label) days.set(label, (days.get(label) ?? 0) + Number(item.quantity ?? 0));
  }
  return days.size === 0 ? "—" : [...days].map(([label, d]) => `${label} ${d} d`).join(" · ");
}

export function PayrollPage() {
  const queryClient = useQueryClient();
  const canManageParameters = useAuthStore((s) => s.hasPermission("payroll.parameter.manage"));
  const canCreate = useAuthStore((s) => s.hasPermission("payroll.create"));
  const canCalculate = useAuthStore((s) => s.hasPermission("payroll.calculate"));
  const canApprove = useAuthStore((s) => s.hasPermission("payroll.approve"));
  const canPay = useAuthStore((s) => s.hasPermission("payroll.pay"));
  const canManageDeductions = useAuthStore((s) => s.hasPermission("payroll.deduction.manage"));

  const { data: parameters } = useQuery({ queryKey: ["payroll-parameters"], queryFn: listPayrollParameters });
  const { data: settings } = useQuery({ queryKey: ["payroll-settings"], queryFn: getPayrollSettings });
  const settingsMutation = useMutation({
    mutationFn: (exemptArt1141: boolean) => updatePayrollSettings({ exemptArt1141 }),
    onSuccess: (data) => queryClient.setQueryData(["payroll-settings"], data),
  });
  const { data: payrolls, isLoading } = useQuery({ queryKey: ["payrolls"], queryFn: () => listPayrolls() });
  const { data: employees } = useQuery({ queryKey: ["employees"], queryFn: () => listEmployees() });
  const employeeNames = new Map((employees?.data ?? []).map((e) => [e.id, `${e.firstName} ${e.lastName}`]));


  const [payrollForm, setPayrollForm] = useState<PayrollPeriodForm>(emptyPayrollForm);
  const navigate = useNavigate();
  // ?tab=electronic|more abre esa pestana (enlaces desde Reportes y "+ Crear").
  const [params] = useSearchParams();
  const [tab, setTab] = useState<PayrollTab>(PAYROLL_TABS.includes(params.get("tab") as PayrollTab) ? (params.get("tab") as PayrollTab) : "payrolls");
  const [showCreate, setShowCreate] = useState(params.get("new") === "1");
  const [confirmDialog, confirm] = useConfirm();
  // Como Siigo: al crear la nomina se escogen los empleados (todos marcados por defecto).
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const periodEmployees = (employees?.data ?? []).filter(
    (e) =>
      e.hireDate.slice(0, 10) <= payrollForm.endDate &&
      (!e.terminationDate || e.terminationDate.slice(0, 10) >= payrollForm.startDate)
  );
  const updatePeriod = (changes: Partial<{ year: number; month: number; preset: PeriodPreset }>) => {
    const next = { ...payrollForm, ...changes };
    setPayrollForm({ ...next, ...periodDates(next.year, next.month, next.preset) });
  };
  const createPayrollMutation = useMutation({
    mutationFn: () =>
      createPayroll({
        year: Number(payrollForm.year),
        month: Number(payrollForm.month),
        periodType: payrollForm.periodType,
        startDate: new Date(payrollForm.startDate),
        endDate: new Date(payrollForm.endDate),
        employeeIds:
          excludedIds.length > 0 ? periodEmployees.filter((e) => !excludedIds.includes(e.id)).map((e) => e.id) : undefined,
      }),
    onSuccess: async (created) => {
      setPayrollForm(emptyPayrollForm());
      setExcludedIds([]);
      setShowCreate(false);
      // Como en Siigo: al crear la nomina se calcula y se pasa de una vez a liquidarla (si el calculo
      // falla, la pantalla de liquidar muestra «Calcular» y el motivo).
      if (canCalculate) await calculatePayroll(created.id).catch(() => undefined);
      queryClient.invalidateQueries({ queryKey: ["payrolls"] });
      navigate(`/payroll/${created.id}/liquidar`);
    },
  });

  const calculateMutation = useMutation({
    mutationFn: (id: string) => calculatePayroll(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["payrolls"] }),
  });
  const approveMutation = useMutation({
    mutationFn: (id: string) => approvePayroll(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["payrolls"] }),
  });
  const payMutation = useMutation({
    mutationFn: (id: string) => payPayroll(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["payrolls"] }),
  });
  const electronicMutation = useMutation({ mutationFn: (id: string) => issueElectronicPayroll(id) });
  const reopenMutation = useMutation({
    mutationFn: (id: string) => reopenPayroll(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payrolls"] });
      queryClient.invalidateQueries({ queryKey: ["payroll"] });
      queryClient.invalidateQueries({ queryKey: ["payroll-deductions"] });
    },
  });
  // Envio de desprendibles: el correo de cada empleado es opcional y se puede escribir aqui mismo.
  const [emailing, setEmailing] = useState<{ payrollId: string; rows: Array<{ employeeId: string; name: string; email: string }> } | null>(null);
  const openEmailing = async (payrollId: string) => {
    const payroll = await getPayroll(payrollId);
    const byId = new Map((employees?.data ?? []).map((e) => [e.id, e]));
    setEmailing({
      payrollId,
      rows: payroll.details
        .filter((d) => d.payslip)
        .map((d) => {
          const e = byId.get(d.employeeId);
          return { employeeId: d.employeeId, name: e ? `${e.firstName} ${e.lastName}` : d.employeeId, email: e?.email ?? "" };
        }),
    });
  };
  const emailMutation = useMutation({
    mutationFn: () => emailPayslips(emailing!.payrollId, emailing!.rows.map((r) => ({ employeeId: r.employeeId, email: r.email.trim() }))),
    onSuccess: () => setEmailing(null),
  });
  const bankFileMutation = useMutation({
    mutationFn: async (id: string) => {
      const payroll = await getPayroll(id);
      const byId = new Map((employees?.data ?? []).map((e) => [e.id, e]));
      return downloadPayrollBankFile(payroll, byId);
    },
  });
  // Nota de ajuste de eliminacion de la nomina electronica de un empleado.
  const [deleting, setDeleting] = useState<{ detailId: string; number: string; employee: string } | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const deleteElectronicMutation = useMutation({
    mutationFn: () => deleteElectronicPayroll(deleting!.detailId, deleteReason),
    onSuccess: () => {
      setDeleting(null);
      setDeleteReason("");
      queryClient.invalidateQueries({ queryKey: ["payroll"] });
    },
  });

  const downloadPayslipMutation = useMutation({
    mutationFn: ({ payslipId, fileName }: { payslipId: string; fileName: string }) =>
      downloadPayslipPdf(payslipId, fileName),
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { data: expandedPayroll } = useQuery({
    queryKey: ["payroll", expandedId],
    queryFn: () => getPayroll(expandedId as string),
    enabled: Boolean(expandedId),
  });

  const { data: deductions } = useQuery({ queryKey: ["payroll-deductions"], queryFn: () => listPayrollDeductions() });
  const [showDeductionForm, setShowDeductionForm] = useState(false);
  const [deductionForm, setDeductionForm] = useState(EMPTY_DEDUCTION_FORM);
  const createDeductionMutation = useMutation({
    mutationFn: () =>
      createPayrollDeduction({
        employeeId: deductionForm.employeeId,
        type: deductionForm.type,
        description: deductionForm.description,
        amountPerPeriod: Number(deductionForm.amountPerPeriod),
        totalAmount: deductionForm.totalAmount ? Number(deductionForm.totalAmount) : undefined,
        startDate: new Date(deductionForm.startDate),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payroll-deductions"] });
      setDeductionForm(EMPTY_DEDUCTION_FORM);
      setShowDeductionForm(false);
    },
  });
  const cancelDeductionMutation = useMutation({
    mutationFn: (id: string) => cancelPayrollDeduction(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["payroll-deductions"] }),
  });

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Nómina</h1>
      {confirmDialog}
      {/* Mismas pestanas que Siigo Nube (Nomina): quien viene de alla encuentra todo donde lo dejo. */}
      <ModuleTabs
        label="Nómina"
        value={tab}
        onChange={(value) => (value === "employees" ? navigate("/employees") : setTab(value))}
        tabs={[
          { value: "payrolls", label: "Nóminas" },
          { value: "employees", label: "Empleados" },
          { value: "electronic", label: "Documentos electrónicos" },
          { value: "more", label: "Más procesos" },
        ]}
      />

      {tab === "payrolls" && (
        <>
      {canCreate && showCreate && (
        <Card className="mb-6">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Nuevo periodo de nomina</h2>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-6"
            onSubmit={(e) => {
              e.preventDefault();
              createPayrollMutation.mutate();
            }}
          >
            <Input
              label="Año"
              type="number"
              value={payrollForm.year}
              onChange={(e) => updatePeriod({ year: Number(e.target.value) })}
              required
            />
            <Input
              label="Mes (1-12)"
              type="number"
              min={1}
              max={12}
              value={payrollForm.month}
              onChange={(e) => updatePeriod({ month: Number(e.target.value) })}
              required
            />
            <Select label="Periodo" value={payrollForm.preset} onChange={(e) => updatePeriod({ preset: e.target.value as PeriodPreset })}>
              <option value="Q1">1ª quincena (del 1 al 15)</option>
              <option value="Q2">2ª quincena (del 16 al último día)</option>
              <option value="MONTH">Mes completo</option>
            </Select>
            <Input
              label="Inicio"
              type="date"
              value={payrollForm.startDate}
              onChange={(e) => setPayrollForm({ ...payrollForm, startDate: e.target.value })}
              required
            />
            <Input
              label="Fin"
              type="date"
              value={payrollForm.endDate}
              onChange={(e) => setPayrollForm({ ...payrollForm, endDate: e.target.value })}
              required
            />
            <div className="self-end">
              <Button
                type="submit"
                loading={createPayrollMutation.isPending}
                disabled={periodEmployees.length > 0 && periodEmployees.every((e) => excludedIds.includes(e.id))}
              >
                Crear periodo
              </Button>
            </div>
          </form>
          {periodEmployees.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold text-slate-600">
                Empleados a liquidar: {periodEmployees.filter((e) => !excludedIds.includes(e.id)).length} de {periodEmployees.length}{" "}
                <span className="font-normal text-slate-400">(desmarque a quien no trabajó en este periodo)</span>
              </p>
              <div className="grid gap-1 sm:grid-cols-3">
                {periodEmployees.map((e) => (
                  <label key={e.id} className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={!excludedIds.includes(e.id)}
                      onChange={(ev) =>
                        setExcludedIds((prev) => (ev.target.checked ? prev.filter((id) => id !== e.id) : [...prev, e.id]))
                      }
                    />
                    {e.firstName} {e.lastName}
                  </label>
                ))}
              </div>
            </div>
          )}
          {createPayrollMutation.isError && (
            <Alert tone="danger" className="mt-2">
              {(createPayrollMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}
      {(reopenMutation.error || bankFileMutation.error || emailMutation.error) && (
        <Alert tone="danger" className="mb-3">
          {((reopenMutation.error ?? bankFileMutation.error ?? emailMutation.error) as Error).message}
        </Alert>
      )}
      {bankFileMutation.data && bankFileMutation.data.missing.length > 0 && (
        <Alert tone="warning" className="mb-3">
          Sin cuenta bancaria registrada (no quedaron en el archivo, págueles aparte o complete su cuenta en Empleados):{" "}
          {bankFileMutation.data.missing.join(", ")}
        </Alert>
      )}
      {emailing && (
        <Card title="Enviar desprendibles por correo" className="mb-3">
          <p className="mb-3 text-sm text-slate-500">
            El correo es opcional: escriba o corrija el de cada empleado. A los que deje en blanco no se les envía.
          </p>
          <div className="space-y-2">
            {emailing.rows.map((r, i) => (
              <div key={r.employeeId} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-3">
                <span className="text-sm text-slate-800">{r.name}</span>
                <Input
                  type="email"
                  className="sm:col-span-2"
                  placeholder="Correo (opcional)"
                  value={r.email}
                  onChange={(e) =>
                    setEmailing({ ...emailing, rows: emailing.rows.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)) })
                  }
                />
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              loading={emailMutation.isPending}
              disabled={!emailing.rows.some((r) => r.email.trim())}
              onClick={() => emailMutation.mutate()}
            >
              Enviar a {emailing.rows.filter((r) => r.email.trim()).length} empleado(s)
            </Button>
            <Button variant="secondary" onClick={() => setEmailing(null)}>
              Cancelar
            </Button>
          </div>
        </Card>
      )}
      {emailMutation.data && (
        <Alert tone={emailMutation.data.failed.length ? "warning" : "success"} className="mb-3">
          Desprendibles enviados por correo: {emailMutation.data.sent.length}.
          {emailMutation.data.withoutEmail.length > 0 && <> Sin envío (correo en blanco): {emailMutation.data.withoutEmail.join(", ")}.</>}
          {emailMutation.data.failed.length > 0 && <> No se pudo enviar a: {emailMutation.data.failed.map((f) => `${f.name} (${f.error})`).join(", ")}.</>}
        </Alert>
      )}
      <Card
        title="Mis nóminas"
        noPadding
        actions={
          canCreate && (
            <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
              <Plus size={14} aria-hidden="true" />
              Crear nómina
            </Button>
          )
        }
      >
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Estado</Th>
                <Th>Nombre</Th>
                <Th>Tipo liquidación</Th>
                <Th>Periodo de pago</Th>
                <Th className="text-right">Total nómina</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {payrolls?.data.map((payroll) => (
                <Fragment key={payroll.id}>
                  {electronicMutation.isError && (
                    <Alert tone="danger" className="mb-3">{(electronicMutation.error as Error).message}</Alert>
                  )}
                  {electronicMutation.data && (
                    <Alert tone={electronicMutation.data.failed > 0 || !electronicMutation.data.monthComplete ? "warning" : "success"} className="mb-3">
                      {!electronicMutation.data.monthComplete
                        ? "La nómina electrónica es mensual: se emite cuando todas las nóminas del mes (las dos quincenas) estén aprobadas."
                        : `Nómina electrónica: ${electronicMutation.data.sent} enviada(s), ${electronicMutation.data.alreadyAccepted} ya autorizada(s)${electronicMutation.data.deleted ? `, ${electronicMutation.data.deleted} eliminada(s)` : ""}, ${electronicMutation.data.failed} con error${electronicMutation.data.failed > 0 ? " (el motivo está en Auditoría)" : ""}.`}
                    </Alert>
                  )}
                  <TableRow>
                    <Td>
                      <Badge tone={payroll.status === "PAID" ? "success" : payroll.status === "DRAFT" ? "neutral" : "info"}>
                        {STATUS_LABEL[payroll.status] ?? payroll.status}
                      </Badge>
                    </Td>
                    <Td className="whitespace-nowrap font-medium text-slate-900">{payrollName(payroll)}</Td>
                    <Td>
                      {payroll.entryMode === "PAID_ENTRY" ? "Nómina ya pagada" : payroll.periodType === "MONTHLY" ? "Mensual" : "Quincenal"}
                    </Td>
                    <Td className="whitespace-nowrap tabular-nums text-slate-600">
                      {payroll.startDate.slice(0, 10)} a {payroll.endDate.slice(0, 10)}
                    </Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">
                      {formatCOP(payroll.totalNetPay ?? 0)}
                      {(payroll.employeeCount ?? 0) > 0 && <span className="block text-xs text-slate-600">{payroll.employeeCount} empleado(s)</span>}
                    </Td>
                    <Td className="space-x-2 text-right">
                      {payroll.entryMode !== "PAID_ENTRY" && (payroll.status === "DRAFT" || payroll.status === "CALCULATED") && (
                        <Button size="sm" onClick={() => navigate(`/payroll/${payroll.id}/liquidar`)}>
                          Liquidar
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setExpandedId(expandedId === payroll.id ? null : payroll.id)}>
                        {expandedId === payroll.id ? "Ocultar" : "Ver detalle"}
                      </Button>
                      {canCalculate && (payroll.status === "DRAFT" || payroll.status === "CALCULATED") && (
                        <Button size="sm" variant="secondary" onClick={() => calculateMutation.mutate(payroll.id)} loading={calculateMutation.isPending}>
                          Calcular
                        </Button>
                      )}
                      {canApprove && payroll.status === "CALCULATED" && (
                        <Button size="sm" onClick={() => approveMutation.mutate(payroll.id)} loading={approveMutation.isPending}>
                          Aprobar
                        </Button>
                      )}
                      {canApprove && (payroll.status === "APPROVED" || payroll.status === "PAID") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => electronicMutation.mutate(payroll.id)}
                          loading={electronicMutation.isPending && electronicMutation.variables === payroll.id}
                        >
                          Emitir nómina electrónica
                        </Button>
                      )}
                      {canPay && payroll.status === "APPROVED" && (
                        <Button size="sm" onClick={() => payMutation.mutate(payroll.id)} loading={payMutation.isPending}>
                          Pagar
                        </Button>
                      )}
                      {(payroll.status === "APPROVED" || payroll.status === "PAID") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => bankFileMutation.mutate(payroll.id)}
                          loading={bankFileMutation.isPending && bankFileMutation.variables === payroll.id}
                          title="Excel con documento, banco, cuenta y neto de cada empleado, para el pago masivo en el portal del banco"
                        >
                          Archivo para el banco
                        </Button>
                      )}
                      {canApprove && (payroll.status === "APPROVED" || payroll.status === "PAID") && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            emailMutation.reset();
                            void openEmailing(payroll.id);
                          }}
                        >
                          Enviar desprendibles por correo
                        </Button>
                      )}
                      {canApprove && payroll.status === "APPROVED" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={reopenMutation.isPending && reopenMutation.variables === payroll.id}
                          onClick={async () => {
                            const ok = await confirm({
                              title: "¿Reabrir esta nómina para corregirla?",
                              message: "Se anula su comprobante contable y la nómina vuelve a quedar calculada, lista para editar y aprobar de nuevo.",
                              confirmLabel: "Reabrir nómina",
                              tone: "danger",
                            });
                            if (ok) reopenMutation.mutate(payroll.id);
                          }}
                        >
                          Editar (reabrir)
                        </Button>
                      )}
                    </Td>
                  </TableRow>
                  {expandedId === payroll.id && expandedPayroll && (
                    <tr>
                      <td colSpan={6} className="bg-slate-50 px-2 py-3">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="text-slate-500">
                              <th className="py-1">Empleado</th>
                              <th>Novedades</th>
                              <th>Devengado</th>
                              <th>Deducciones</th>
                              <th>Neto a pagar</th>
                              <th>Costo empleador</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {expandedPayroll.details.map((detail) => (
                              <tr key={detail.id} className="border-t border-slate-200">
                                <td className="py-1">{employeeNames.get(detail.employeeId) ?? detail.employeeId}</td>
                                <td className="text-slate-600">{noveltySummary(detail.items)}</td>
                                <td>{formatCOP(detail.grossTotal)}</td>
                                <td>{formatCOP(detail.totalDeductions)}</td>
                                <td className="font-semibold text-slate-900">{formatCOP(detail.netPay)}</td>
                                <td>{formatCOP(detail.employerCostTotal)}</td>
                                <td className="text-right">
                                  {detail.payslip && (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      loading={downloadPayslipMutation.isPending}
                                      onClick={() =>
                                        downloadPayslipMutation.mutate({
                                          payslipId: detail.payslip!.id,
                                          fileName: `Desprendible-${(employeeNames.get(detail.employeeId) ?? detail.employeeId).replace(/\s+/g, "-")}-${payroll.startDate.slice(0, 10)}-a-${payroll.endDate.slice(0, 10)}.pdf`,
                                        })
                                      }
                                    >
                                      Desprendible PDF
                                    </Button>
                                  )}
                                  {detail.payslip && <PayslipWhatsAppStatus payslipId={detail.payslip.id} />}
                                  {detail.electronicPayroll && (
                                    <div className="mt-1 flex items-center justify-end gap-2">
                                      {detail.electronicPayroll.adjustmentNumber ? (
                                        <Badge tone="danger">
                                          {detail.electronicPayroll.fullNumber} eliminada ({detail.electronicPayroll.adjustmentNumber})
                                        </Badge>
                                      ) : (
                                        <>
                                          <Badge tone={detail.electronicPayroll.status === "ACCEPTED" ? "success" : "warning"}>
                                            {detail.electronicPayroll.fullNumber}
                                          </Badge>
                                          {detail.electronicPayroll.status === "ACCEPTED" && (
                                            <Button
                                              size="sm"
                                              variant="secondary"
                                              onClick={() => {
                                                deleteElectronicMutation.reset();
                                                setDeleting({
                                                  detailId: detail.id,
                                                  number: detail.electronicPayroll!.fullNumber,
                                                  employee: employeeNames.get(detail.employeeId) ?? detail.employeeId,
                                                });
                                              }}
                                            >
                                              Eliminar ante la DIAN
                                            </Button>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {deleting && expandedPayroll.details.some((d) => d.id === deleting.detailId) && (
                          <div className="mt-3 rounded border border-red-200 bg-red-50 p-3 text-sm">
                            <p className="mb-2 font-medium text-red-800">
                              Eliminar la nómina electrónica {deleting.number} de {deleting.employee}
                            </p>
                            <p className="mb-2 text-xs text-red-700">
                              Se emite una nota de ajuste de eliminación ante la DIAN. No se puede deshacer, y la nómina de este
                              empleado para este mes no se vuelve a emitir sola.
                            </p>
                            <Input
                              label="Motivo"
                              value={deleteReason}
                              maxLength={250}
                              onChange={(e) => setDeleteReason(e.target.value)}
                              placeholder="Ej: se emitió a un empleado que no correspondía"
                            />
                            {deleteElectronicMutation.isError && (
                              <Alert tone="danger" className="mt-2">{(deleteElectronicMutation.error as Error).message}</Alert>
                            )}
                            <div className="mt-2 flex gap-2">
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={deleteReason.trim().length < 5}
                                loading={deleteElectronicMutation.isPending}
                                onClick={() => deleteElectronicMutation.mutate()}
                              >
                                Emitir nota de eliminación
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setDeleting(null)}>
                                Cancelar
                              </Button>
                            </div>
                          </div>
                        )}
                        {expandedPayroll.details.length === 0 && (
                          <p className="py-2 text-xs text-slate-400">Este periodo aun no se ha calculado.</p>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
        {payrolls?.data.length === 0 && <p className="p-4 text-sm text-slate-400">Todavía no hay nóminas. Use «Crear nómina».</p>}
      </Card>
        </>
      )}

      {tab === "electronic" && (
        <ElectronicPayrollDocumentsCard payrolls={payrolls?.data ?? []} employees={employees?.data ?? []} canIssue={canApprove} />
      )}

      {tab === "more" && (
        <>
      {canManageParameters && settings && (
        <Card className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Configuracion de la empresa</h2>
          <label className="flex items-start gap-3 text-sm text-slate-700">
            <input
              type="checkbox"
              className="mt-1"
              checked={settings.exemptArt1141}
              disabled={settingsMutation.isPending}
              onChange={(e) => settingsMutation.mutate(e.target.checked)}
            />
            <span>
              <span className="font-medium text-slate-900">Exonerada de aportes (art. 114-1 del Estatuto Tributario)</span>
              <br />
              No paga salud del empleador (8,5%), SENA (2%) ni ICBF (3%) por los trabajadores que ganan menos de 10
              salarios minimos. Aplica a sociedades y personas juridicas declarantes de renta, personas naturales con 2 o
              mas trabajadores y contribuyentes del regimen SIMPLE. No aplica a entidades sin animo de lucro ni a personas
              naturales con un solo trabajador. Confirmelo con su contador. Se aplica al calcular (o recalcular) la nomina.
            </span>
          </label>
          <p className="mt-3 text-xs text-slate-500">
            La reforma laboral se aplica sola segun la fecha: jornada nocturna desde las 7 p. m. (desde el 25/12/2025),
            recargo dominical y festivo de 80% / 90% (desde el 01/07/2026) / 100% (desde el 01/07/2027) y jornada de 42
            horas (divisor 210, desde el 15/07/2026).
          </p>
        </Card>
      )}

      <PayrollParametersCard queryKey={["payroll-parameters"]} list={listPayrollParameters} />

      {canApprove && <PaidPayrollCard />}

      {canCalculate && <BenefitSettlementsCard canSettle={canApprove} />}

      <PayrollBonusesCard canManage={canCalculate} />

      {(canManageDeductions || (deductions?.data.length ?? 0) > 0) && (
        <Card className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Deducciones recurrentes (libranzas/embargos)</h2>
            {canManageDeductions && (
              <Button size="sm" variant="secondary" onClick={() => setShowDeductionForm((v) => !v)}>
                {showDeductionForm ? "Cancelar" : "Nueva deduccion"}
              </Button>
            )}
          </div>

          {showDeductionForm && canManageDeductions && (
            <form
              className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-6"
              onSubmit={(e) => {
                e.preventDefault();
                createDeductionMutation.mutate();
              }}
            >
              <div className="col-span-2 sm:col-span-2">
                <label className="mb-1 block text-sm font-medium text-slate-700">Empleado</label>
                <select
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                  value={deductionForm.employeeId}
                  onChange={(e) => setDeductionForm({ ...deductionForm, employeeId: e.target.value })}
                  required
                >
                  <option value="">Seleccionar...</option>
                  {employees?.data.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.firstName} {emp.lastName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Tipo</label>
                <select
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                  value={deductionForm.type}
                  onChange={(e) => setDeductionForm({ ...deductionForm, type: e.target.value as "LOAN_DEDUCTION" | "GARNISHMENT" })}
                >
                  <option value="LOAN_DEDUCTION">Libranza</option>
                  <option value="GARNISHMENT">Embargo</option>
                </select>
              </div>
              <Input
                label="Descripcion"
                value={deductionForm.description}
                onChange={(e) => setDeductionForm({ ...deductionForm, description: e.target.value })}
                required
              />
              <Input
                label="Cuota por periodo"
                type="number"
                value={deductionForm.amountPerPeriod}
                onChange={(e) => setDeductionForm({ ...deductionForm, amountPerPeriod: e.target.value })}
                required
              />
              <Input
                label="Monto total (opcional)"
                type="number"
                hint="Vacio = indefinida hasta cancelar"
                value={deductionForm.totalAmount}
                onChange={(e) => setDeductionForm({ ...deductionForm, totalAmount: e.target.value })}
              />
              <Input
                label="Fecha inicio"
                type="date"
                value={deductionForm.startDate}
                onChange={(e) => setDeductionForm({ ...deductionForm, startDate: e.target.value })}
                required
              />
              <div className="col-span-full">
                <Button type="submit" loading={createDeductionMutation.isPending}>
                  Guardar deduccion
                </Button>
              </div>
              {createDeductionMutation.isError && (
                <Alert tone="danger" className="col-span-full">
                  {(createDeductionMutation.error as Error).message}
                </Alert>
              )}
            </form>
          )}

          {(deductions?.data.length ?? 0) > 0 ? (
            <Table>
              <TableHead>
                <tr>
                  <Th>Empleado</Th>
                  <Th>Tipo</Th>
                  <Th>Descripcion</Th>
                  <Th>Cuota/periodo</Th>
                  <Th>Saldo</Th>
                  <Th>Estado</Th>
                  <Th></Th>
                </tr>
              </TableHead>
              <TableBody>
                {deductions?.data.map((d) => (
                  <TableRow key={d.id}>
                    <Td>{employeeNames.get(d.employeeId) ?? d.employeeId}</Td>
                    <Td>{DEDUCTION_TYPE_LABEL[d.type] ?? d.type}</Td>
                    <Td>{d.description}</Td>
                    <Td>{formatCOP(d.amountPerPeriod)}</Td>
                    <Td>{d.remainingBalance !== null ? formatCOP(d.remainingBalance) : "Indefinida"}</Td>
                    <Td>
                      <Badge tone={d.status === "ACTIVE" ? "success" : d.status === "COMPLETED" ? "info" : "neutral"}>
                        {DEDUCTION_STATUS_LABEL[d.status] ?? d.status}
                      </Badge>
                    </Td>
                    <Td className="text-right">
                      {canManageDeductions && d.status === "ACTIVE" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={cancelDeductionMutation.isPending && cancelDeductionMutation.variables === d.id}
                          onClick={() => cancelDeductionMutation.mutate(d.id)}
                        >
                          Cancelar
                        </Button>
                      )}
                    </Td>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-slate-400">Sin deducciones recurrentes registradas.</p>
          )}
        </Card>
      )}
        </>
      )}
    </AppLayout>
  );
}

/** Item 41 de docs/ALCANCE.md: estado de envio del desprendible por WhatsApp + reenvio manual. */
function PayslipWhatsAppStatus({ payslipId }: { payslipId: string }) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["payslip-whatsapp-deliveries", payslipId],
    queryFn: () => listPayslipWhatsAppDeliveries(payslipId),
  });
  const resendMutation = useMutation({
    mutationFn: () => resendPayslipWhatsApp(payslipId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["payslip-whatsapp-deliveries", payslipId] }),
  });

  const latest = data?.data[0];
  if (!latest) return null;

  return (
    <div className="mt-1 text-xs text-slate-500">
      {latest.success ? (
        "Enviado por WhatsApp"
      ) : (
        <>
          <span>Fallo el envio por WhatsApp</span>
          {hasPermission("payroll.approve") && (
            <Button size="sm" variant="secondary" loading={resendMutation.isPending} onClick={() => resendMutation.mutate()} className="ml-2">
              Reenviar
            </Button>
          )}
        </>
      )}
    </div>
  );
}
