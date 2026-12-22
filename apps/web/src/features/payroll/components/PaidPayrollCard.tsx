import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { listEmployees } from "../../employees/api/employee.api";
import { listPayrollParameters, registerPaidPayroll, type PaidPayrollRowInput } from "../api/payroll.api";
import { AUTOFILL_TRIGGERS, autoFillPaidValues } from "../lib/paid-payroll-autofill";
import {
  PAID_FIELDS,
  downloadPaidPayrollTemplate,
  readPaidPayrollSheet,
  toNumber,
  totalsOf,
  type PaidField,
  type PaidValues,
} from "../lib/paid-payroll-fields";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

function previousMonth(): { year: number; month: number } {
  const now = new Date();
  return now.getMonth() === 0 ? { year: now.getFullYear() - 1, month: 12 } : { year: now.getFullYear(), month: now.getMonth() };
}

/**
 * "Nomina ya pagada": para transmitir la nomina electronica de meses atrasados con lo que de verdad se
 * pago, sin volver a liquidar. Se escribe por empleado o se sube la plantilla de Excel; al guardar,
 * el mes queda aprobado y la nomina electronica sale a la DIAN por Factus.
 */
export function PaidPayrollCard() {
  const queryClient = useQueryClient();
  const initial = previousMonth();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const [postAccounting, setPostAccounting] = useState(false);
  const [values, setValues] = useState<Record<string, PaidValues>>({});
  const [included, setIncluded] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { data: employeesData } = useQuery({ queryKey: ["employees", "all"], queryFn: () => listEmployees(), enabled: open });
  const employees = useMemo(() => {
    const periodStart = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
    const periodEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    // Los que trabajaron ese mes: contratados antes de que terminara y sin retiro antes de que empezara.
    return (employeesData?.data ?? []).filter(
      (e) => e.hireDate.slice(0, 10) <= periodEnd && (!e.terminationDate || e.terminationDate.slice(0, 10) >= periodStart)
    );
  }, [employeesData, year, month]);

  const { data: parameters } = useQuery({ queryKey: ["payroll-parameters"], queryFn: listPayrollParameters, enabled: open });
  const parameter = (parameters?.data ?? []).find((p) => p.year === year);

  const selected = employees.filter((e) => included[e.id]);

  // Elegir un empleado (clic o doble clic en su nombre, o «Escribir valores»): queda marcado y se abren
  // sus valores. Antes el nombre solo abria/cerraba, asi que un doble clic abria y cerraba sin marcarlo.
  function chooseEmployee(employeeId: string) {
    setIncluded((prev) => ({ ...prev, [employeeId]: true }));
    setExpanded(employeeId);
    setConfirming(false);
  }

  function setField(employeeId: string, key: PaidField, value: string) {
    setValues((prev) => {
      const next = { ...prev[employeeId], [key]: value };
      // Con el salario y los dias se llenan solos el auxilio, horas extra, salud, pension y FSP.
      const filled = parameter && AUTOFILL_TRIGGERS.includes(key) ? autoFillPaidValues(next, parameter, new Date(Date.UTC(year, month, 0, 12))) : next;
      return { ...prev, [employeeId]: filled };
    });
    setIncluded((prev) => ({ ...prev, [employeeId]: true }));
    setConfirming(false);
  }

  async function onFile(file: File) {
    try {
      const { byDocument, warnings } = await readPaidPayrollSheet(file);
      const nextValues: Record<string, PaidValues> = { ...values };
      const nextIncluded: Record<string, boolean> = {};
      const notFound: string[] = [];
      for (const [doc, row] of byDocument) {
        const employee = employees.find((e) => e.documentNumber.replace(/[^\dA-Za-z]/g, "") === doc);
        if (!employee) {
          notFound.push(doc);
          continue;
        }
        nextValues[employee.id] = row;
        nextIncluded[employee.id] = true;
      }
      setValues(nextValues);
      setIncluded(nextIncluded);
      setConfirming(false);
      setImportNotes([
        `Se cargaron ${Object.keys(nextIncluded).length} empleado(s) del Excel. Revise los valores antes de enviar.`,
        ...(notFound.length ? [`Estas cedulas no son empleados de ese mes en Contapro: ${notFound.join(", ")}`] : []),
        ...warnings,
      ]);
    } catch (err) {
      setImportNotes([(err as Error).message]);
    }
  }

  function rowsToSend(): PaidPayrollRowInput[] {
    return selected.map((e) => {
      const v = values[e.id] ?? {};
      const row: Record<string, number | string> = { employeeId: e.id };
      for (const f of PAID_FIELDS) {
        const n = toNumber(v[f.key]);
        if (n !== undefined) row[f.key] = n;
      }
      return { daysWorked: 0, salary: 0, health: 0, pension: 0, ...row } as PaidPayrollRowInput;
    });
  }

  const mutation = useMutation({
    mutationFn: () => registerPaidPayroll({ year, month, postAccounting, rows: rowsToSend() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payrolls"] });
      setConfirming(false);
      setValues({});
      setIncluded({});
      setImportNotes([]);
    },
  });

  const grand = selected.reduce(
    (acc, e) => {
      const t = totalsOf(values[e.id] ?? {});
      return { gross: acc.gross + t.gross, deductions: acc.deductions + t.deductions, net: acc.net + t.net };
    },
    { gross: 0, deductions: 0, net: 0 }
  );

  if (!open) {
    return (
      <Card className="mb-6" title="Nómina ya pagada (meses atrasados)">
        <p className="mb-3 text-sm text-slate-600">
          ¿Debe nóminas electrónicas de meses pasados? Escriba lo que les pagó a sus empleados, o súbalo en Excel, y Contapro las envía a la
          DIAN tal cual, sin volver a liquidar.
        </p>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Registrar nómina ya pagada
        </Button>
      </Card>
    );
  }

  return (
    <Card className="mb-6" title="Nómina ya pagada (meses atrasados)">
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Select label="Mes" value={month} onChange={(e) => { setMonth(Number(e.target.value)); setConfirming(false); }}>
          {MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>
              {name}
            </option>
          ))}
        </Select>
        <Input label="Año" type="number" value={year} onChange={(e) => { setYear(Number(e.target.value)); setConfirming(false); }} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => void downloadPaidPayrollTemplate(employees)} disabled={employees.length === 0}>
          Descargar plantilla de Excel
        </Button>
        <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={employees.length === 0}>
          Subir Excel lleno
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onFile(file);
            e.target.value = "";
          }}
        />
        <span className="text-sm text-slate-500">o escriba los valores de cada empleado abajo.</span>
      </div>

      {importNotes.length > 0 && (
        <Alert tone="info" className="mb-4">
          {importNotes.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </Alert>
      )}

      {employees.length === 0 && <Alert tone="warning">No hay empleados que hayan trabajado en {MONTHS[month - 1]} de {year}.</Alert>}

      <div className="mb-4 space-y-2">
        {employees.map((e) => {
          const t = totalsOf(values[e.id] ?? {});
          const netPaid = toNumber(values[e.id]?.netPaid);
          const mismatch = netPaid !== undefined && Math.abs(netPaid - t.net) > 1;
          return (
            <div key={e.id} className="rounded-md border border-slate-200">
              <div className="flex flex-wrap items-center gap-3 px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Incluir a ${e.firstName} ${e.lastName}`}
                  className="h-4 w-4"
                  checked={Boolean(included[e.id])}
                  onChange={(ev) => { setIncluded({ ...included, [e.id]: ev.target.checked }); setConfirming(false); }}
                />
                <button
                  type="button"
                  title="Clic para escoger este empleado y escribir sus valores"
                  className="flex-1 text-left text-sm font-medium text-slate-900 hover:text-brand-600"
                  onClick={() => chooseEmployee(e.id)}
                >
                  {e.firstName} {e.lastName} <span className="font-normal text-slate-500">· CC {e.documentNumber}</span>
                </button>
                <span className="text-sm text-slate-600">
                  Devengado {formatCOP(t.gross)} · Deducciones {formatCOP(t.deductions)} · <strong>Neto {formatCOP(t.net)}</strong>
                </span>
                <Button size="sm" variant="secondary" onClick={() => (expanded === e.id ? setExpanded(null) : chooseEmployee(e.id))}>
                  {expanded === e.id ? "Cerrar" : "Escribir valores"}
                </Button>
              </div>
              {mismatch && (
                <Alert tone="warning" className="mx-3 mb-2">
                  El neto no cuadra: con estos valores da {formatCOP(t.net)} y escribió que pagó {formatCOP(netPaid)}.
                </Alert>
              )}
              {expanded === e.id && (
                <div className="border-t border-slate-200 px-3 py-3">
                  {(["Devengos", "Deducciones", "Control"] as const).map((group) => (
                    <div key={group} className="mb-3">
                      <p className="mb-2 text-xs font-semibold uppercase text-slate-500">{group}</p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {PAID_FIELDS.filter((f) => f.group === group).map((f) => (
                          <Input
                            key={f.key}
                            label={f.label}
                            type="number"
                            min={0}
                            value={values[e.id]?.[f.key] ?? ""}
                            onChange={(ev) => setField(e.id, f.key, ev.target.value)}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <label className="mb-4 flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-1" checked={postAccounting} onChange={(e) => setPostAccounting(e.target.checked)} />
        <span>
          Registrar también el asiento contable de esta nómina. Déjelo sin marcar si la contabilidad de ese mes ya la lleva en otro
          programa (quedaría doble).
        </span>
      </label>

      {mutation.isSuccess && (
        <Alert tone={mutation.data.electronic.failed > 0 ? "warning" : "success"} className="mb-4">
          Nómina de {MONTHS[mutation.data.payroll.month - 1]} {mutation.data.payroll.year} registrada. Nómina electrónica: {mutation.data.electronic.sent} enviada(s)
          {mutation.data.electronic.failed > 0 &&
            `, ${mutation.data.electronic.failed} con error (el motivo está en Auditoría; corrija y use "Emitir nómina electrónica" en esa nómina)`}
          .
        </Alert>
      )}
      {mutation.isError && (
        <Alert tone="danger" className="mb-4">
          {(mutation.error as Error).message}
        </Alert>
      )}

      {confirming ? (
        <Alert tone="warning" className="mb-3">
          Va a enviar a la DIAN la nómina electrónica de <strong>{MONTHS[month - 1]} de {year}</strong> para {selected.length} empleado(s): devengado{" "}
          {formatCOP(grand.gross)}, deducciones {formatCOP(grand.deductions)}, neto {formatCOP(grand.net)}. Después de enviada, un error solo se
          corrige con una nota de ajuste. ¿Los valores están bien?
          <div className="mt-2 flex gap-2">
            <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
              Sí, enviar a la DIAN
            </Button>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              Revisar otra vez
            </Button>
          </div>
        </Alert>
      ) : (
        <div className="flex gap-2">
          <Button onClick={() => setConfirming(true)} disabled={selected.length === 0}>
            Revisar y enviar ({selected.length} empleado{selected.length === 1 ? "" : "s"})
          </Button>
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cerrar
          </Button>
        </div>
      )}
    </Card>
  );
}
