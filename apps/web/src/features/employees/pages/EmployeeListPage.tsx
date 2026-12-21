import { Fragment, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EmployeeUsersCard } from "../components/EmployeeUsersCard";
import { EmployeeImportCard } from "../components/EmployeeImportCard";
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
import { EmptyState } from "../../../components/ui/EmptyState";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import {
  createEmployee,
  deactivateEmployee,
  type EmployeeRecord,
  listEmployees,
  updateEmployee,
} from "../api/employee.api";

const CONTRACT_TYPES = [
  { value: "INDEFINITE", label: "Indefinido" },
  { value: "FIXED_TERM", label: "Termino fijo" },
  { value: "SERVICE", label: "Obra o labor" },
  { value: "LEARNING", label: "Aprendizaje" },
];

const ARL_LEVELS = ["I", "II", "III", "IV", "V"];

const EMPTY_FORM = {
  documentType: "CC",
  documentNumber: "",
  firstName: "",
  middleName: "",
  lastName: "",
  secondLastName: "",
  position: "",
  contractType: "INDEFINITE",
  baseSalary: "",
  hireDate: "",
  eps: "",
  arlRiskLevel: "I",
  pensionFund: "",
  compensationFund: "",
  salaryType: "ORDINARY",
  weeklyHours: "",
  email: "",
  phone: "",
  bankName: "",
  bankAccountNumber: "",
};

const EMPTY_EDIT = {
  firstName: "",
  middleName: "",
  lastName: "",
  secondLastName: "",
  email: "",
  phone: "",
  bankName: "",
  bankAccountNumber: "",
  position: "",
  baseSalary: "",
  salaryType: "ORDINARY",
  weeklyHours: "",
  withholdingDependents: false,
  withholdingHousingInterest: "",
  withholdingPrepaidHealth: "",
  withholdingVoluntaryPension: "",
};

function formatDate(value: string | null): string {
  return value ? value.slice(0, 10) : "-";
}

export function EmployeeListPage() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canCreate = useAuthStore((s) => s.hasPermission("employee.create"));
  const canUpdate = useAuthStore((s) => s.hasPermission("employee.update"));
  const canDeactivate = useAuthStore((s) => s.hasPermission("employee.deactivate"));
  // Listar usuarios exige rbac.manage (administrador).
  const canLinkUsers = useAuthStore((s) => s.hasPermission("employee.update") && s.hasPermission("rbac.manage"));

  const { data, isLoading } = useQuery({ queryKey: ["employees"], queryFn: () => listEmployees() });

  const [form, setForm] = useState(EMPTY_FORM);
  const createMutation = useMutation({
    mutationFn: () =>
      createEmployee({
        branchId: user!.branchId!,
        documentType: form.documentType,
        documentNumber: form.documentNumber,
        firstName: form.firstName.trim(),
        middleName: form.middleName.trim() || undefined,
        lastName: form.lastName.trim(),
        secondLastName: form.secondLastName.trim() || undefined,
        position: form.position,
        contractType: form.contractType as "INDEFINITE" | "FIXED_TERM" | "SERVICE" | "LEARNING",
        baseSalary: Number(form.baseSalary),
        hireDate: new Date(form.hireDate),
        eps: form.eps || undefined,
        arlRiskLevel: form.arlRiskLevel as "I" | "II" | "III" | "IV" | "V",
        pensionFund: form.pensionFund || undefined,
        compensationFund: form.compensationFund || undefined,
        salaryType: form.salaryType as "ORDINARY" | "INTEGRAL",
        weeklyHours: form.weeklyHours ? Number(form.weeklyHours) : null,
        // Opcionales: el correo solo se usa para enviarle el desprendible; banco y cuenta para el archivo de pagos.
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        bankName: form.bankName.trim() || undefined,
        bankAccountNumber: form.bankAccountNumber.trim() || undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      setForm(EMPTY_FORM);
    },
  });

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState(EMPTY_EDIT);
  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      updateEmployee(id, {
        firstName: editValues.firstName.trim(),
        middleName: editValues.middleName.trim(),
        lastName: editValues.lastName.trim(),
        secondLastName: editValues.secondLastName.trim(),
        position: editValues.position,
        baseSalary: Number(editValues.baseSalary),
        salaryType: editValues.salaryType as "ORDINARY" | "INTEGRAL",
        weeklyHours: editValues.weeklyHours ? Number(editValues.weeklyHours) : null,
        withholdingDependents: editValues.withholdingDependents,
        withholdingHousingInterest: Number(editValues.withholdingHousingInterest || 0),
        withholdingPrepaidHealth: Number(editValues.withholdingPrepaidHealth || 0),
        withholdingVoluntaryPension: Number(editValues.withholdingVoluntaryPension || 0),
        email: editValues.email.trim() || null,
        phone: editValues.phone.trim() || null,
        bankName: editValues.bankName.trim() || null,
        bankAccountNumber: editValues.bankAccountNumber.trim() || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      setEditingId(null);
    },
  });

  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);
  const [terminationDate, setTerminationDate] = useState("");
  const deactivateMutation = useMutation({
    mutationFn: (id: string) => deactivateEmployee(id, terminationDate),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      setDeactivatingId(null);
    },
  });

  function startEdit(employee: EmployeeRecord) {
    setEditingId(employee.id);
    setEditValues({
      firstName: employee.firstName,
      middleName: employee.middleName ?? "",
      lastName: employee.lastName,
      secondLastName: employee.secondLastName ?? "",
      email: employee.email ?? "",
      phone: employee.phone ?? "",
      bankName: employee.bankName ?? "",
      bankAccountNumber: employee.bankAccountNumber ?? "",
      position: employee.position,
      baseSalary: String(employee.baseSalary),
      salaryType: employee.salaryType,
      weeklyHours: employee.weeklyHours ? String(employee.weeklyHours) : "",
      withholdingDependents: employee.withholdingDependents,
      withholdingHousingInterest: employee.withholdingHousingInterest ? String(employee.withholdingHousingInterest) : "",
      withholdingPrepaidHealth: employee.withholdingPrepaidHealth ? String(employee.withholdingPrepaidHealth) : "",
      withholdingVoluntaryPension: employee.withholdingVoluntaryPension ? String(employee.withholdingVoluntaryPension) : "",
    });
  }

  return (
    <AppLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Empleados</h1>

      {canCreate && (
        <Card title="Nuevo empleado" className="mb-6">
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input
              placeholder="Cedula"
              value={form.documentNumber}
              onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
              required
            />
            <Input
              placeholder="Primer nombre"
              value={form.firstName}
              onChange={(e) => setForm({ ...form, firstName: e.target.value })}
              required
            />
            <Input placeholder="Segundo nombre (opcional)" value={form.middleName} onChange={(e) => setForm({ ...form, middleName: e.target.value })} />
            <Input
              placeholder="Primer apellido"
              value={form.lastName}
              onChange={(e) => setForm({ ...form, lastName: e.target.value })}
              required
            />
            <Input placeholder="Segundo apellido (opcional)" value={form.secondLastName} onChange={(e) => setForm({ ...form, secondLastName: e.target.value })} />
            <Input
              placeholder="Cargo"
              value={form.position}
              onChange={(e) => setForm({ ...form, position: e.target.value })}
              required
            />
            <Select value={form.contractType} onChange={(e) => setForm({ ...form, contractType: e.target.value })}>
              {CONTRACT_TYPES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Input
              placeholder="Salario base"
              type="number"
              value={form.baseSalary}
              onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
              required
            />
            <Select value={form.salaryType} onChange={(e) => setForm({ ...form, salaryType: e.target.value })}>
              <option value="ORDINARY">Salario ordinario</option>
              <option value="INTEGRAL">Salario integral (min. 13 SMMLV)</option>
            </Select>
            <Input
              placeholder="Horas por semana (vacío = jornada completa)"
              title="Tiempo parcial: horas por semana pactadas. Vacío = jornada completa (42 h). El salario mínimo se vuelve proporcional."
              type="number"
              min={1}
              max={47}
              value={form.weeklyHours}
              onChange={(e) => setForm({ ...form, weeklyHours: e.target.value })}
            />
            <Input
              placeholder="Fecha de ingreso"
              type="date"
              value={form.hireDate}
              onChange={(e) => setForm({ ...form, hireDate: e.target.value })}
              required
            />
            <Select value={form.arlRiskLevel} onChange={(e) => setForm({ ...form, arlRiskLevel: e.target.value })}>
              {ARL_LEVELS.map((l) => (
                <option key={l} value={l}>
                  ARL nivel {l}
                </option>
              ))}
            </Select>
            <Input placeholder="EPS" value={form.eps} onChange={(e) => setForm({ ...form, eps: e.target.value })} />
            <Input
              placeholder="Fondo de pension"
              value={form.pensionFund}
              onChange={(e) => setForm({ ...form, pensionFund: e.target.value })}
            />
            <Input
              placeholder="Caja de compensacion"
              value={form.compensationFund}
              onChange={(e) => setForm({ ...form, compensationFund: e.target.value })}
            />
            <Input type="email" placeholder="Correo (opcional)" title="Opcional: para enviarle el desprendible de pago" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input placeholder="Celular (opcional)" title="Opcional: para enviarle el desprendible por WhatsApp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Input placeholder="Banco (opcional)" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
            <Input placeholder="Numero de cuenta (opcional)" value={form.bankAccountNumber} onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })} />
            <Button type="submit" loading={createMutation.isPending}>
              Crear
            </Button>
          </form>
          {createMutation.isError && (
            <Alert tone="danger" className="mt-2">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      {canCreate && user?.branchId && data && <EmployeeImportCard branchId={user.branchId} existing={data.data} />}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : data?.data.length === 0 ? (
          <EmptyState title="No hay empleados registrados." />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Documento</Th>
                <Th>Nombre</Th>
                <Th>Cargo</Th>
                <Th>Contrato</Th>
                <Th>Salario</Th>
                <Th>Ingreso</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {data?.data.map((employee) => (
                <Fragment key={employee.id}>
                <TableRow>
                  <Td>{employee.documentNumber}</Td>
                  <Td>
                    {[employee.firstName, employee.middleName, employee.lastName, employee.secondLastName].filter(Boolean).join(" ")}
                  </Td>
                  <Td>
                    {editingId === employee.id ? (
                      <Input
                        className="w-32"
                        value={editValues.position}
                        onChange={(e) => setEditValues({ ...editValues, position: e.target.value })}
                      />
                    ) : (
                      employee.position
                    )}
                  </Td>
                  <Td>{CONTRACT_TYPES.find((c) => c.value === employee.contractType)?.label ?? employee.contractType}</Td>
                  <Td>
                    {editingId === employee.id ? (
                      <Input
                        type="number"
                        className="w-28"
                        value={editValues.baseSalary}
                        onChange={(e) => setEditValues({ ...editValues, baseSalary: e.target.value })}
                      />
                    ) : (
                      <>
                        {formatCOP(employee.baseSalary)}
                        {employee.weeklyHours && <span className="block text-xs text-slate-500">Tiempo parcial · {employee.weeklyHours} h/semana</span>}
                      </>
                    )}
                  </Td>
                  <Td>{formatDate(employee.hireDate)}</Td>
                  <Td>
                    <Badge tone={employee.status === "ACTIVE" ? "success" : "neutral"}>
                      {employee.status === "ACTIVE" ? "Activo" : "Inactivo"}
                    </Badge>
                  </Td>
                  <Td className="space-x-2 text-right">
                    {canUpdate && editingId === employee.id && (
                      <>
                        <Button size="sm" loading={updateMutation.isPending} onClick={() => updateMutation.mutate(employee.id)}>
                          Guardar
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setEditingId(null)}>
                          Cancelar
                        </Button>
                      </>
                    )}
                    {canUpdate && editingId !== employee.id && employee.status === "ACTIVE" && (
                      <Button size="sm" variant="secondary" onClick={() => startEdit(employee)}>
                        Editar
                      </Button>
                    )}
                    {canDeactivate && employee.status === "ACTIVE" && deactivatingId !== employee.id && (
                      <Button size="sm" variant="danger" onClick={() => setDeactivatingId(employee.id)}>
                        Dar de baja
                      </Button>
                    )}
                    {canDeactivate && deactivatingId === employee.id && (
                      <span className="inline-flex items-center gap-2">
                        <Input
                          type="date"
                          className="w-auto"
                          value={terminationDate}
                          onChange={(e) => setTerminationDate(e.target.value)}
                        />
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={!terminationDate}
                          loading={deactivateMutation.isPending}
                          onClick={() => deactivateMutation.mutate(employee.id)}
                        >
                          Confirmar
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setDeactivatingId(null)}>
                          Cancelar
                        </Button>
                      </span>
                    )}
                  </Td>
                </TableRow>
                {canUpdate && editingId === employee.id && (
                  <TableRow>
                    <Td colSpan={8} className="bg-slate-50">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                        <Input label="Primer nombre" value={editValues.firstName} onChange={(e) => setEditValues({ ...editValues, firstName: e.target.value })} />
                        <Input label="Segundo nombre" value={editValues.middleName} onChange={(e) => setEditValues({ ...editValues, middleName: e.target.value })} />
                        <Input label="Primer apellido" value={editValues.lastName} onChange={(e) => setEditValues({ ...editValues, lastName: e.target.value })} />
                        <Input label="Segundo apellido" value={editValues.secondLastName} onChange={(e) => setEditValues({ ...editValues, secondLastName: e.target.value })} />
                        <div className="hidden sm:block" />
                        <Select
                          value={editValues.salaryType}
                          onChange={(e) => setEditValues({ ...editValues, salaryType: e.target.value })}
                        >
                          <option value="ORDINARY">Salario ordinario</option>
                          <option value="INTEGRAL">Salario integral (min. 13 SMMLV)</option>
                        </Select>
                        <Input
                          placeholder="Horas por semana (vacío = completa)"
                          title="Tiempo parcial: horas por semana pactadas. Vacío = jornada completa (42 h). El salario mínimo se vuelve proporcional."
                          type="number"
                          min={1}
                          max={47}
                          value={editValues.weeklyHours}
                          onChange={(e) => setEditValues({ ...editValues, weeklyHours: e.target.value })}
                        />
                        <label className="flex items-center gap-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            checked={editValues.withholdingDependents}
                            onChange={(e) => setEditValues({ ...editValues, withholdingDependents: e.target.checked })}
                          />
                          Tiene dependientes (retención)
                        </label>
                        <Input type="email" placeholder="Correo (opcional)" value={editValues.email} onChange={(e) => setEditValues({ ...editValues, email: e.target.value })} />
                        <Input placeholder="Celular (opcional)" value={editValues.phone} onChange={(e) => setEditValues({ ...editValues, phone: e.target.value })} />
                        <Input placeholder="Banco (opcional)" value={editValues.bankName} onChange={(e) => setEditValues({ ...editValues, bankName: e.target.value })} />
                        <Input placeholder="Numero de cuenta (opcional)" value={editValues.bankAccountNumber} onChange={(e) => setEditValues({ ...editValues, bankAccountNumber: e.target.value })} />
                        <Input
                          type="number"
                          placeholder="Intereses de vivienda / mes"
                          value={editValues.withholdingHousingInterest}
                          onChange={(e) => setEditValues({ ...editValues, withholdingHousingInterest: e.target.value })}
                        />
                        <Input
                          type="number"
                          placeholder="Medicina prepagada / mes"
                          value={editValues.withholdingPrepaidHealth}
                          onChange={(e) => setEditValues({ ...editValues, withholdingPrepaidHealth: e.target.value })}
                        />
                        <Input
                          type="number"
                          placeholder="Pensión voluntaria o AFC / mes"
                          value={editValues.withholdingVoluntaryPension}
                          onChange={(e) => setEditValues({ ...editValues, withholdingVoluntaryPension: e.target.value })}
                        />
                      </div>
                      <p className="mt-2 text-xs text-slate-500">
                        Soportes que el trabajador certifica para bajar su retención en la fuente (valores mensuales). Contapro aplica
                        los topes de ley: dependientes 10% hasta 32 UVT, vivienda hasta 100 UVT, prepagada hasta 16 UVT, voluntarios
                        hasta 30% del ingreso, y en total máximo 40% / 1.340 UVT al año.
                      </p>
                      {updateMutation.isError && (
                        <Alert tone="danger" className="mt-2">
                          {(updateMutation.error as Error).message}
                        </Alert>
                      )}
                    </Td>
                  </TableRow>
                )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      {canLinkUsers && data && <EmployeeUsersCard employees={data.data} />}
    </AppLayout>
  );
}
