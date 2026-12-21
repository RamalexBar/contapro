import { AnnualClosingCard, WithholdingReturnReport } from "../components/ClosingAndTaxCards";
import { useSearchParams } from "react-router-dom";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listAllBranches } from "../../inventory/api/branch.api";
import { formatCOP, round2 } from "@erp/shared-utils";
import { Plus, Trash2 } from "lucide-react";
import { PartyCombobox } from "../../../components/ui/PartyCombobox";
import { listCustomers } from "../../customers/api/customer.api";
import { listSuppliers } from "../../suppliers/api/supplier.api";
import { listEmployees } from "../../employees/api/employee.api";
import { downloadWorkbook } from "../../../lib/spreadsheet";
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
import { AccountCombobox } from "../components/AccountCombobox";
import { CorrectEntryCard } from "../components/CorrectEntryCard";
import { ChartOfAccountsImportCard } from "../components/ChartOfAccountsImportCard";
import { SiigoImportCard } from "../components/SiigoImportCard";
import { VatSummaryReport } from "../components/VatSummaryReport";
import { NiifStatementsReport } from "../components/NiifStatementsReport";
import { TrialBalanceByThirdPartyReport } from "../components/TrialBalanceByThirdPartyReport";
import { InventoryReconciliationReport } from "../components/InventoryReconciliationReport";
import {
  type AccountType,
  type WithholdingType,
  MAX_PRINCIPAL_ACCOUNT_LEVEL,
  activateAccount,
  closeFinancialPeriod,
  createAccount,
  createCostCenter,
  createEntry,
  createWithholdingConcept,
  deactivateAccount,
  deactivateCostCenter,
  deactivateWithholdingConcept,
  enableAccountDirectEntries,
  getBalanceSheet,
  getCashFlow,
  getIncomeStatement,
  getLedger,
  listAccounts,
  listCostCenters,
  listEntries,
  listFinancialPeriods,
  listWithholdingConcepts,
  postEntry,
  printJournalEntryPdf,
  reopenFinancialPeriod,
  updateAccount,
  updateCostCenter,
  updateWithholdingConcept,
  voidEntry,
  type JournalEntryRecord,
} from "../api/accounting.api";

const ACCOUNT_TYPES: { value: AccountType; label: string }[] = [
  { value: "ASSET", label: "Activo" },
  { value: "LIABILITY", label: "Pasivo" },
  { value: "EQUITY", label: "Patrimonio" },
  { value: "INCOME", label: "Ingreso" },
  { value: "EXPENSE", label: "Gasto" },
];

const ENTRY_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Borrador",
  POSTED: "Confirmado",
  VOID: "Anulado",
};

const WITHHOLDING_TYPES: { value: WithholdingType; label: string }[] = [
  { value: "RETEFUENTE", label: "Retencion en la fuente" },
  { value: "RETEICA", label: "ReteICA" },
  { value: "RETEIVA", label: "ReteIVA" },
];

type Section = "accounts" | "entries" | "reports" | "periods" | "withholding" | "cost-centers";
type ReportTab = "balance" | "thirdparty" | "income" | "cashflow" | "ledger" | "vat" | "withholding350" | "niif" | "inventory";
const REPORT_TAB_LABELS: Record<ReportTab, string> = {
  balance: "Balance General",
  thirdparty: "Balance de prueba x tercero",
  income: "Estado de Resultados",
  cashflow: "Flujo de caja",
  ledger: "Libro mayor",
  vat: "Resumen de IVA",
  withholding350: "Formulario 350",
  niif: "Estados NIIF",
  inventory: "Conciliación inventario (1435)",
};

function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function todayStr(): string {
  return formatLocalDate(new Date());
}

function monthAgoStr(): string {
  const d = new Date();
  d.setMonth(d.getMonth() - 1);
  return formatLocalDate(d);
}

function ActiveBadge({ active }: { active: boolean }) {
  return <Badge tone={active ? "success" : "neutral"}>{active ? "Activo" : "Inactivo"}</Badge>;
}

/** Clases del PUC para los botones del Plan de cuentas (la empresa puede no tener la cuenta de la clase, ej. 7). */
const PUC_CLASSES: Array<[string, string]> = [
  ["1", "Activo"],
  ["2", "Pasivo"],
  ["3", "Patrimonio"],
  ["4", "Ingresos"],
  ["5", "Gastos"],
  ["6", "Costos de ventas"],
  ["7", "Costos de produccion o de operacion"],
  ["8", "Cuentas de orden deudoras"],
  ["9", "Cuentas de orden acreedoras"],
];

function AccountsSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts });
  const [form, setForm] = useState({ code: "", name: "", type: "ASSET" as AccountType, parentId: "", acceptsEntries: true });
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  function invalidate() {
    return queryClient.invalidateQueries({ queryKey: ["accounting", "accounts"] });
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createAccount({
        code: form.code,
        name: form.name,
        type: form.type,
        parentId: form.parentId || undefined,
        acceptsEntries: form.acceptsEntries,
      }),
    onSuccess: () => {
      invalidate();
      setForm({ code: "", name: "", type: "ASSET", parentId: "", acceptsEntries: true });
    },
  });

  const activateMutation = useMutation({ mutationFn: activateAccount, onSuccess: invalidate });
  const deactivateMutation = useMutation({ mutationFn: deactivateAccount, onSuccess: invalidate });
  const enableEntriesMutation = useMutation({ mutationFn: enableAccountDirectEntries, onSuccess: invalidate });
  const updateMutation = useMutation({
    mutationFn: (id: string) => updateAccount(id, { name: editName }),
    onSuccess: () => {
      invalidate();
      setEditingId(null);
    },
  });

  const accounts = data?.data ?? [];

  /** Al escribir el codigo, la cuenta madre es la existente de codigo mas largo que lo antecede
   * (111005 -> 1110 Bancos) y el tipo sale del primer digito -- asi ninguna cuenta queda suelta. */
  function onCodeChange(code: string) {
    const parent = accounts
      .filter((a) => code.length > a.code.length && code.startsWith(a.code))
      .sort((a, b) => b.code.length - a.code.length)[0];
    const typeByClass: Record<string, AccountType> = { "1": "ASSET", "2": "LIABILITY", "3": "EQUITY", "4": "INCOME", "5": "EXPENSE", "6": "EXPENSE", "7": "EXPENSE" };
    setForm((f) => ({ ...f, code, parentId: parent?.id ?? "", type: parent?.type ?? typeByClass[code[0] ?? ""] ?? f.type }));
  }
  const filtered = useMemo(() => {
    const sorted = [...accounts].sort((a, b) => a.code.localeCompare(b.code));
    const plain = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const q = plain(search.trim());
    if (!q) return sorted;
    // Numeros: por codigo ("5" = toda la clase 5). Letras: por palabras del nombre, sin importar tildes.
    if (/^\d+$/.test(q)) return sorted.filter((a) => a.code.startsWith(q));
    const words = q.split(/\s+/);
    return sorted.filter((a) => words.every((w) => plain(a.name).includes(w)));
  }, [accounts, search]);

  return (
    <div className="space-y-6">
      {canManage && <ChartOfAccountsImportCard />}
      {canManage && <SiigoImportCard />}

      {canManage && (
        <Card title="Nueva cuenta">
          <p className="mb-3 text-sm text-slate-500">
            Para agregar una subcuenta que no este en el plan (ej. 111005 Bancolombia). Escriba el codigo y Contapro elige sola
            la cuenta madre y el tipo. Para bancos es mejor crearlos en <b>Bancos</b>: ahi la subcuenta se crea y se amarra
            sola.
          </p>
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <label className="text-xs font-medium text-slate-600">
              Codigo
              <Input placeholder="Ej. 111005" inputMode="numeric" value={form.code} onChange={(e) => onCodeChange(e.target.value.replace(/\D/g, ""))} required />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Nombre
              <Input placeholder="Ej. Bancolombia ahorros" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Tipo
              <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as AccountType })}>
                {ACCOUNT_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Va dentro de (cuenta madre)
              <AccountCombobox
                accounts={accounts}
                value={form.parentId}
                onChange={(id) => setForm({ ...form, parentId: id })}
                filter={() => true}
                placeholder="Se elige sola al escribir el codigo"
              />
            </label>
            <div className="flex items-end">
              <Button type="submit" className="w-full" loading={createMutation.isPending}>
                Crear
              </Button>
            </div>
          </form>
          {form.code && !form.parentId && (
            <p className="mt-2 text-xs text-amber-700">No hay una cuenta madre para ese codigo: revise el numero (ej. 111005 va dentro de 1110).</p>
          )}
          {createMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      <Card title="Plan unico de cuentas (PUC)">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm text-slate-500">
            Escriba un numero (ej. 5 para gastos, 1110 para bancos) o una palabra, y active con un clic las cuentas que vaya a usar.
          </p>
          {/* Para mandarle el plan de cuentas al contador (lo pidio la contadora de TecniNacional). */}
          <Button
            size="sm"
            variant="secondary"
            disabled={accounts.length === 0}
            onClick={() => {
              const typeLabel = Object.fromEntries(ACCOUNT_TYPES.map((t) => [t.value, t.label]));
              const rows: unknown[][] = [["Codigo", "Nombre", "Tipo", "Nivel", "Recibe movimientos", "Estado"]];
              for (const a of [...accounts].sort((x, y) => x.code.localeCompare(y.code))) {
                rows.push([a.code, a.name, typeLabel[a.type] ?? a.type, a.level, a.acceptsEntries ? "Si" : "No", a.isActive ? "Activa" : "Inactiva"]);
              }
              void downloadWorkbook(`plan-de-cuentas_${new Date().toISOString().slice(0, 10)}.xlsx`, "PUC", rows, [12, 50, 14, 7, 18, 10]);
            }}
          >
            Descargar Excel
          </Button>
        </div>
        <Input
          placeholder="Escriba un codigo (ej. 5) o una palabra (ej. bancos)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="mb-3"
        />
        {isLoading ? (
          <Spinner />
        ) : !search.trim() ? (
          // Sin busqueda: solo las clases, como botones -- la lista completa es demasiado larga para leerla.
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {PUC_CLASSES.filter(([digit]) => accounts.some((a) => a.code.startsWith(digit))).map(([digit, name]) => (
              <button
                key={digit}
                type="button"
                onClick={() => setSearch(digit)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:border-brand-400 hover:bg-brand-50"
              >
                <span className="font-mono text-slate-500">{digit}</span>{" "}
                <span className="font-medium text-slate-900">{accounts.find((a) => a.code === digit)?.name ?? name}</span>
                <span className="block text-xs text-slate-400">
                  {accounts.filter((x) => x.code.startsWith(digit) && x.acceptsEntries && x.isActive).length} cuentas activas
                </span>
              </button>
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {filtered.map((a) => {
              const isEditable = a.level > MAX_PRINCIPAL_ACCOUNT_LEVEL;
              const isEditing = editingId === a.id;
              if (!a.acceptsEntries) {
                return (
                  <li key={a.id} className="flex items-center justify-between gap-3 bg-slate-50 px-3 py-1.5" style={{ paddingLeft: 12 + (a.level - 1) * 12 }}>
                    <span className="text-xs font-semibold uppercase text-slate-500">
                      <span className="font-mono">{a.code}</span> · {a.name}
                    </span>
                    {canManage && a.level > 2 && (
                      <button
                        type="button"
                        className="text-xs text-slate-400 hover:text-brand-600 hover:underline"
                        disabled={enableEntriesMutation.isPending}
                        onClick={() => enableEntriesMutation.mutate(a.id)}
                        title="Permitir registrar movimientos directamente en esta cuenta, ademas de en sus subcuentas"
                      >
                        Habilitar movimientos
                      </button>
                    )}
                  </li>
                );
              }
              return (
                <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2" style={{ paddingLeft: 12 + (a.level - 1) * 12 }}>
                  <div className="min-w-0 flex-1 text-sm">
                    {isEditing ? (
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                    ) : (
                      <>
                        <span className="font-mono text-slate-500">{a.code}</span>{" "}
                        <span className={a.isActive ? "text-slate-900" : "text-slate-400"}>{a.name}</span>
                      </>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {!isEditing && <ActiveBadge active={a.isActive} />}
                    {canManage &&
                      (isEditing ? (
                        <>
                          <Button size="sm" loading={updateMutation.isPending} onClick={() => updateMutation.mutate(a.id)}>
                            Guardar
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => setEditingId(null)}>
                            Cancelar
                          </Button>
                        </>
                      ) : (
                        <>
                          {isEditable && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setEditingId(a.id);
                                setEditName(a.name);
                              }}
                            >
                              Editar
                            </Button>
                          )}
                          {a.isActive ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              loading={deactivateMutation.isPending && deactivateMutation.variables === a.id}
                              onClick={() => deactivateMutation.mutate(a.id)}
                            >
                              Desactivar
                            </Button>
                          ) : (
                            <Button size="sm" loading={activateMutation.isPending && activateMutation.variables === a.id} onClick={() => activateMutation.mutate(a.id)}>
                              Activar
                            </Button>
                          )}
                        </>
                      ))}
                  </div>
                </li>
              );
            })}
            {filtered.length === 0 && <li className="p-4 text-sm text-slate-400">Sin resultados. Si la cuenta no existe, créela arriba en "Nueva cuenta".</li>}
          </ul>
        )}
        {enableEntriesMutation.isError && (
          <Alert tone="danger" className="mt-3">
            {(enableEntriesMutation.error as Error).message}
          </Alert>
        )}
      </Card>
    </div>
  );
}

function WithholdingSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["withholding-concepts"], queryFn: listWithholdingConcepts });
  const emptyForm = { code: "", name: "", type: "RETEFUENTE" as WithholdingType, ratePercent: "", dianConceptCode: "", minBaseUvt: "", nonDeclarantRatePercent: "" };
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", ratePercent: "", dianConceptCode: "", minBaseUvt: "", nonDeclarantRatePercent: "" });
  const uvt = data?.uvt ?? null;
  /** "10 UVT ($523.740)" o "Sin minimo". */
  const minBaseLabel = (minBaseUvt: number) =>
    minBaseUvt > 0 ? `${minBaseUvt} UVT${uvt ? ` (${formatCOP(minBaseUvt * uvt)})` : ""}` : "Sin minimo";
  /** En ICA los municipios hablan de tarifa por mil: 1 % = 10 por mil. */
  const rateLabel = (type: WithholdingType, ratePercent: number) =>
    type === "RETEICA" ? `${ratePercent}% (${Math.round(ratePercent * 10 * 100) / 100} por mil)` : `${ratePercent}%`;

  function invalidate() {
    return queryClient.invalidateQueries({ queryKey: ["withholding-concepts"] });
  }

  const createMutation = useMutation({
    mutationFn: () =>
      createWithholdingConcept({
        code: form.code,
        name: form.name,
        type: form.type,
        ratePercent: Number(form.ratePercent),
        dianConceptCode: form.dianConceptCode || undefined,
        minBaseUvt: form.minBaseUvt ? Number(form.minBaseUvt) : 0,
        nonDeclarantRatePercent: form.nonDeclarantRatePercent ? Number(form.nonDeclarantRatePercent) : null,
      }),
    onSuccess: () => {
      invalidate();
      setForm(emptyForm);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      updateWithholdingConcept(id, {
        name: editForm.name,
        ratePercent: Number(editForm.ratePercent),
        dianConceptCode: editForm.dianConceptCode || undefined,
        minBaseUvt: editForm.minBaseUvt ? Number(editForm.minBaseUvt) : 0,
        nonDeclarantRatePercent: editForm.nonDeclarantRatePercent ? Number(editForm.nonDeclarantRatePercent) : null,
      }),
    onSuccess: () => {
      invalidate();
      setEditingId(null);
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: deactivateWithholdingConcept,
    onSuccess: () => invalidate(),
  });

  return (
    <div className="space-y-6">
      {canManage && (
        <Card title="Nuevo concepto de retencion">
          <p className="mb-3 text-sm text-slate-500">
            Cada venta o compra puede aplicar uno o mas de estos conceptos. Los de fabrica traen las bases y tarifas
            del Decreto 572 de 2025 (compras desde 10 UVT al 2,5 %, servicios desde 2 UVT al 4 %; 3,5 % y 6 % si el
            proveedor no declara renta). En una compra, la retencion solo se practica si la base alcanza el minimo.
            Ajusta la de ICA a la tarifa de tu municipio (en %; 1 % = 10 por mil).
          </p>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input placeholder="Codigo" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />
            <Input placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as WithholdingType })}>
              {WITHHOLDING_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Input
              type="number"
              step="0.01"
              placeholder="Tarifa %"
              value={form.ratePercent}
              onChange={(e) => setForm({ ...form, ratePercent: e.target.value })}
              required
            />
            <Input
              placeholder="Codigo DIAN retencion (opcional, ej. 1301)"
              value={form.dianConceptCode}
              onChange={(e) => setForm({ ...form, dianConceptCode: e.target.value })}
            />
            <Input
              type="number"
              step="0.01"
              min="0"
              placeholder="Base minima en UVT (0 = sin minimo)"
              value={form.minBaseUvt}
              onChange={(e) => setForm({ ...form, minBaseUvt: e.target.value })}
            />
            <Input
              type="number"
              step="0.01"
              min="0"
              placeholder="Tarifa no declarante % (opcional)"
              value={form.nonDeclarantRatePercent}
              onChange={(e) => setForm({ ...form, nonDeclarantRatePercent: e.target.value })}
            />
            <Button type="submit" loading={createMutation.isPending}>
              Crear
            </Button>
          </form>
          {createMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Codigo</Th>
                <Th>Nombre</Th>
                <Th>Tipo</Th>
                <Th>Tarifa</Th>
                <Th>No declarante</Th>
                <Th>Base minima</Th>
                <Th>Codigo DIAN</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {data?.data.map((c) =>
                canManage && editingId === c.id ? (
                  <TableRow key={c.id}>
                    <Td className="font-medium text-slate-900">{c.code}</Td>
                    <Td>
                      <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                    </Td>
                    <Td>{WITHHOLDING_TYPES.find((t) => t.value === c.type)?.label ?? c.type}</Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step="0.01"
                          className="w-20"
                          value={editForm.ratePercent}
                          onChange={(e) => setEditForm({ ...editForm, ratePercent: e.target.value })}
                        />
                        %
                      </div>
                    </Td>
                    <Td>
                      <Input
                        type="number"
                        step="0.01"
                        className="w-20"
                        placeholder="—"
                        value={editForm.nonDeclarantRatePercent}
                        onChange={(e) => setEditForm({ ...editForm, nonDeclarantRatePercent: e.target.value })}
                      />
                    </Td>
                    <Td>
                      <div className="flex items-center gap-1">
                        <Input
                          type="number"
                          step="0.01"
                          className="w-20"
                          value={editForm.minBaseUvt}
                          onChange={(e) => setEditForm({ ...editForm, minBaseUvt: e.target.value })}
                        />
                        UVT
                      </div>
                    </Td>
                    <Td>
                      <Input
                        className="w-24"
                        value={editForm.dianConceptCode}
                        onChange={(e) => setEditForm({ ...editForm, dianConceptCode: e.target.value })}
                      />
                    </Td>
                    <Td>
                      <ActiveBadge active={c.isActive} />
                    </Td>
                    <Td className="space-x-2 text-right">
                      <Button size="sm" loading={updateMutation.isPending} onClick={() => updateMutation.mutate(c.id)}>
                        Guardar
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEditingId(null)}>
                        Cancelar
                      </Button>
                    </Td>
                  </TableRow>
                ) : (
                  <TableRow key={c.id}>
                    <Td className="font-medium text-slate-900">{c.code}</Td>
                    <Td>{c.name}</Td>
                    <Td>{WITHHOLDING_TYPES.find((t) => t.value === c.type)?.label ?? c.type}</Td>
                    <Td>{rateLabel(c.type, c.ratePercent)}</Td>
                    <Td>{c.nonDeclarantRatePercent !== null ? `${c.nonDeclarantRatePercent}%` : "—"}</Td>
                    <Td>{minBaseLabel(c.minBaseUvt)}</Td>
                    <Td className={c.dianConceptCode ? "" : "text-warning-600"}>{c.dianConceptCode ?? "Sin asignar"}</Td>
                    <Td>
                      <ActiveBadge active={c.isActive} />
                    </Td>
                    <Td className="space-x-2 text-right">
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingId(c.id);
                              setEditForm({
                                name: c.name,
                                ratePercent: String(c.ratePercent),
                                dianConceptCode: c.dianConceptCode ?? "",
                                minBaseUvt: String(c.minBaseUvt),
                                nonDeclarantRatePercent: c.nonDeclarantRatePercent !== null ? String(c.nonDeclarantRatePercent) : "",
                              });
                            }}
                          >
                            Editar
                          </Button>
                          {c.isActive && (
                            <Button
                              size="sm"
                              variant="danger"
                              loading={deactivateMutation.isPending}
                              onClick={() => deactivateMutation.mutate(c.id)}
                            >
                              Desactivar
                            </Button>
                          )}
                        </>
                      )}
                    </Td>
                  </TableRow>
                )
              )}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function CostCentersSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["cost-centers"], queryFn: listCostCenters });
  const [form, setForm] = useState({ code: "", name: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  function invalidate() {
    return queryClient.invalidateQueries({ queryKey: ["cost-centers"] });
  }

  const createMutation = useMutation({
    mutationFn: () => createCostCenter(form),
    onSuccess: () => {
      invalidate();
      setForm({ code: "", name: "" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) => updateCostCenter(id, { name: editName }),
    onSuccess: () => {
      invalidate();
      setEditingId(null);
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: deactivateCostCenter,
    onSuccess: () => invalidate(),
  });

  return (
    <div className="space-y-6">
      {canManage && (
        <Card title="Nuevo centro de costo">
          <p className="mb-3 text-sm text-slate-500">
            Etiqueta comprobantes manuales y gastos operativos por area/proyecto (ej. sucursal, departamento) para
            poder filtrar el Estado de Resultados y el Libro Mayor por ese mismo centro.
          </p>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input placeholder="Codigo" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />
            <Input placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            <Button type="submit" loading={createMutation.isPending}>
              Crear
            </Button>
          </form>
          {createMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Codigo</Th>
                <Th>Nombre</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {data?.data.map((c) =>
                canManage && editingId === c.id ? (
                  <TableRow key={c.id}>
                    <Td className="font-medium text-slate-900">{c.code}</Td>
                    <Td>
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                    </Td>
                    <Td>
                      <ActiveBadge active={c.isActive} />
                    </Td>
                    <Td className="space-x-2 text-right">
                      <Button size="sm" loading={updateMutation.isPending} onClick={() => updateMutation.mutate(c.id)}>
                        Guardar
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEditingId(null)}>
                        Cancelar
                      </Button>
                    </Td>
                  </TableRow>
                ) : (
                  <TableRow key={c.id}>
                    <Td className="font-medium text-slate-900">{c.code}</Td>
                    <Td>{c.name}</Td>
                    <Td>
                      <ActiveBadge active={c.isActive} />
                    </Td>
                    <Td className="space-x-2 text-right">
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingId(c.id);
                              setEditName(c.name);
                            }}
                          >
                            Editar
                          </Button>
                          {c.isActive && (
                            <Button
                              size="sm"
                              variant="danger"
                              loading={deactivateMutation.isPending}
                              onClick={() => deactivateMutation.mutate(c.id)}
                            >
                              Desactivar
                            </Button>
                          )}
                        </>
                      )}
                    </Td>
                  </TableRow>
                )
              )}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

const EMPTY_ENTRY_LINE = { accountId: "", thirdParty: "", debit: "", credit: "", description: "" };

/** Tipo de comprobante en palabras (antes se veia el codigo interno, ej. RECEIVABLE_COLLECTION). */
const ENTRY_TYPE_LABEL: Record<string, string> = {
  MANUAL: "Manual",
  SALE: "Venta",
  RETURN: "Devolución",
  PURCHASE: "Compra",
  SUPPLIER_PAYMENT: "Pago a proveedor",
  RECEIVABLE_COLLECTION: "Recaudo de cartera",
  RECEIVABLE_ADJUSTMENT: "Ajuste de cartera",
  PAYROLL: "Nómina",
  SETTLEMENT: "Prestaciones / liquidación",
  SHIFT_CLOSE: "Cierre de caja",
  CASH_ADJUSTMENT: "Ajuste de caja",
  INVENTORY: "Inventario",
  CLOSING: "Cierre anual",
  SIIGO: "Importado de Siigo",
  EXPENSE: "Gasto",
};

function EntriesSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data: entries, isLoading } = useQuery({ queryKey: ["accounting", "entries"], queryFn: () => listEntries() });
  const { data: accounts } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts });
  const { data: costCenters } = useQuery({ queryKey: ["cost-centers"], queryFn: listCostCenters });

  const [date, setDate] = useState(todayStr());
  const [description, setDescription] = useState("");
  const [costCenterId, setCostCenterId] = useState("");
  const [lines, setLines] = useState([{ ...EMPTY_ENTRY_LINE }, { ...EMPTY_ENTRY_LINE }]);
  // Terceros para la columna «Tercero» (como Siigo): clientes, proveedores y empleados. Valor "Tipo:id".
  const { data: customerList } = useQuery({ queryKey: ["customers"], queryFn: () => listCustomers(), enabled: canManage });
  const { data: supplierList } = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers(), enabled: canManage });
  const { data: employeeList } = useQuery({ queryKey: ["employees"], queryFn: () => listEmployees(), enabled: canManage, retry: false });
  const thirdParties = useMemo(
    () => [
      ...(customerList?.data ?? []).map((c) => ({ id: `Customer:${c.id}`, name: c.name, document: `Cliente ${c.documentNumber}` })),
      ...(supplierList?.data ?? []).map((s) => ({ id: `Supplier:${s.id}`, name: s.name, document: `Proveedor ${s.nit}` })),
      ...(employeeList?.data ?? []).map((e) => ({ id: `Employee:${e.id}`, name: `${e.firstName} ${e.lastName}`, document: `Empleado ${e.documentNumber}` })),
    ],
    [customerList, supplierList, employeeList]
  );
  const totalDebit = round2(lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0));
  const totalCredit = round2(lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0));
  const difference = round2(totalDebit - totalCredit);
  const entryBlockReason = !description.trim()
    ? "Escriba la descripción."
    : lines.filter((l) => l.accountId).length < 2
      ? "Elija al menos dos cuentas."
      : lines.some((l) => Number(l.debit) > 0 && Number(l.credit) > 0)
        ? "Cada línea va al débito o al crédito, no a los dos."
        : totalDebit === 0
          ? "Escriba los valores."
          : difference !== 0
            ? `No cuadra: diferencia de ${formatCOP(difference)}.`
            : null;

  const createMutation = useMutation({
    mutationFn: () =>
      createEntry({
        date,
        description,
        costCenterId: costCenterId || undefined,
        lines: lines
          .filter((l) => l.accountId)
          .map((l) => ({
            accountId: l.accountId,
            debit: Number(l.debit) || 0,
            credit: Number(l.credit) || 0,
            description: l.description || undefined,
            ...(l.thirdParty
              ? { thirdPartyType: l.thirdParty.split(":")[0] as "Customer" | "Supplier" | "Employee", thirdPartyId: l.thirdParty.split(":")[1] }
              : {}),
          })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounting", "entries"] });
      setDescription("");
      setCostCenterId("");
      setLines([{ ...EMPTY_ENTRY_LINE }, { ...EMPTY_ENTRY_LINE }]);
    },
  });

  const postMutation = useMutation({
    mutationFn: postEntry,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounting", "entries"] }),
  });
  const voidMutation = useMutation({
    mutationFn: voidEntry,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounting", "entries"] }),
  });
  const printMutation = useMutation({ mutationFn: printJournalEntryPdf });
  const [correcting, setCorrecting] = useState<JournalEntryRecord | null>(null);
  const [correctedNotice, setCorrectedNotice] = useState<string | null>(null);
  const numberById = useMemo(() => new Map((entries?.data ?? []).map((e) => [e.id, e.number])), [entries]);

  function updateLine(index: number, field: string, value: string) {
    setLines(lines.map((l, i) => (i === index ? { ...l, [field]: value } : l)));
  }

  function entryStatusTone(status: string): "neutral" | "success" | "danger" {
    if (status === "POSTED") return "success";
    if (status === "VOID") return "danger";
    return "neutral";
  }

  return (
    <div className="space-y-6">
      {canManage && (
        <Card>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            {/* Encabezado tipo documento, como el «Nuevo comprobante contable» de Siigo. */}
            <div className="mb-5 border-b border-slate-200 pb-4">
              <h2 className="text-2xl font-light text-brand-600">Nuevo comprobante contable</h2>
              <p className="mt-1 text-xs text-slate-500">Asiento manual (ajustes, causaciones, reclasificaciones). Queda en borrador hasta confirmarlo.</p>
            </div>
            <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-[180px_1fr_240px]">
              <Input type="date" label="Fecha de elaboración" value={date} onChange={(e) => setDate(e.target.value)} required />
              <Input label="Descripción" placeholder="ej. Ajuste por diferencia en cambio" value={description} onChange={(e) => setDescription(e.target.value)} required />
              <Select label="Centro de costo" value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)}>
                <option value="">Sin centro de costo</option>
                {costCenters?.data
                  .filter((c) => c.isActive)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} {c.name}
                    </option>
                  ))}
              </Select>
            </div>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="bg-slate-100 text-left text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="w-10 px-2 py-2 text-center">#</th>
                    <th className="w-[260px] px-2 py-2">Cuenta contable</th>
                    <th className="w-[230px] px-2 py-2">Tercero</th>
                    <th className="px-2 py-2">Descripción</th>
                    <th className="w-32 px-2 py-2 text-right">Débito</th>
                    <th className="w-32 px-2 py-2 text-right">Crédito</th>
                    <th className="w-10 px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.map((line, i) => (
                    <tr key={i}>
                      <td className="px-2 py-2 text-center text-xs text-slate-400">{i + 1}</td>
                      <td className="px-2 py-2">
                        <AccountCombobox accounts={accounts?.data ?? []} value={line.accountId} onChange={(id) => updateLine(i, "accountId", id)} />
                      </td>
                      <td className="px-2 py-2">
                        <PartyCombobox
                          ariaLabel={`Tercero línea ${i + 1}`}
                          parties={thirdParties}
                          value={line.thirdParty}
                          onChange={(v) => updateLine(i, "thirdParty", v)}
                          special={[{ value: "", label: "Sin tercero" }]}
                          emptyLabel="Sin tercero"
                        />
                      </td>
                      <td className="px-2 py-2">
                        <Input aria-label={`Descripción línea ${i + 1}`} value={line.description} onChange={(e) => updateLine(i, "description", e.target.value)} />
                      </td>
                      <td className="px-2 py-2">
                        <Input aria-label={`Débito línea ${i + 1}`} type="number" min={0} step="any" className="text-right" value={line.debit} onChange={(e) => updateLine(i, "debit", e.target.value)} />
                      </td>
                      <td className="px-2 py-2">
                        <Input aria-label={`Crédito línea ${i + 1}`} type="number" min={0} step="any" className="text-right" value={line.credit} onChange={(e) => updateLine(i, "credit", e.target.value)} />
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          title="Quitar línea"
                          aria-label={`Quitar línea ${i + 1}`}
                          disabled={lines.length <= 2}
                          onClick={() => setLines(lines.filter((_, idx) => idx !== i))}
                          className="rounded p-1 text-danger-500 hover:bg-danger-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                        >
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t border-slate-200 bg-slate-50 text-sm">
                  <tr>
                    <td colSpan={4} className="px-2 py-2 text-right font-semibold text-slate-700">
                      Total
                    </td>
                    <td className="px-4 py-2 text-right font-semibold text-slate-900">{formatCOP(totalDebit)}</td>
                    <td className="px-4 py-2 text-right font-semibold text-slate-900">{formatCOP(totalCredit)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={4} className={`px-2 pb-2 text-right font-semibold ${difference === 0 ? "text-success-700" : "text-danger-600"}`}>
                      Diferencia
                    </td>
                    <td colSpan={2} className={`px-4 pb-2 text-right font-semibold ${difference === 0 ? "text-success-700" : "text-danger-600"}`}>
                      {formatCOP(difference)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:underline"
                onClick={() => setLines([...lines, { ...EMPTY_ENTRY_LINE }])}
              >
                <Plus size={14} /> Agregar línea
              </button>
              <span className="ml-auto text-xs text-warning-600">{entryBlockReason}</span>
              <Button type="submit" loading={createMutation.isPending} disabled={entryBlockReason !== null}>
                Crear comprobante
              </Button>
            </div>
          </form>
          {createMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      {correcting && (
        <CorrectEntryCard
          key={correcting.id}
          entry={correcting}
          accounts={accounts?.data ?? []}
          costCenters={costCenters?.data ?? []}
          onCancel={() => setCorrecting(null)}
          onDone={(corrected) => {
            setCorrectedNotice(`Listo: el comprobante #${correcting.number} quedó anulado y se creó el #${corrected.number} con la corrección.`);
            setCorrecting(null);
            queryClient.invalidateQueries({ queryKey: ["accounting"] });
          }}
        />
      )}
      {correctedNotice && (
        <Alert tone="success">{correctedNotice}</Alert>
      )}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>#</Th>
                <Th>Fecha</Th>
                <Th>Descripcion</Th>
                <Th>Tipo</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {entries?.data.map((entry) => (
                <TableRow key={entry.id}>
                  <Td className="font-medium text-slate-900">{entry.number}</Td>
                  <Td>{entry.date.slice(0, 10)}</Td>
                  <Td>
                    {entry.description}
                    {entry.correctsEntryId && numberById.has(entry.correctsEntryId) && (
                      <span className="block text-xs text-slate-500">Corrige el #{numberById.get(entry.correctsEntryId)}</span>
                    )}
                    {entry.correctedByEntryId && numberById.has(entry.correctedByEntryId) && (
                      <span className="block text-xs text-slate-500">Corregido con el #{numberById.get(entry.correctedByEntryId)}</span>
                    )}
                  </Td>
                  <Td>{ENTRY_TYPE_LABEL[entry.type] ?? entry.type}</Td>
                  <Td>
                    <Badge tone={entryStatusTone(entry.status)}>{ENTRY_STATUS_LABEL[entry.status] ?? entry.status}</Badge>
                  </Td>
                  <Td className="space-x-2 text-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => printMutation.mutate(entry.id)}
                      loading={printMutation.isPending && printMutation.variables === entry.id}
                    >
                      Imprimir
                    </Button>
                    {canManage && entry.status === "DRAFT" && (
                      <Button size="sm" onClick={() => postMutation.mutate(entry.id)} loading={postMutation.isPending}>
                        Confirmar comprobante
                      </Button>
                    )}
                    {canManage && entry.status === "POSTED" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setCorrectedNotice(null);
                          setCorrecting(entry);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        Corregir
                      </Button>
                    )}
                    {canManage && entry.status === "POSTED" && (
                      <Button size="sm" variant="danger" onClick={() => voidMutation.mutate(entry.id)} loading={voidMutation.isPending}>
                        Anular comprobante
                      </Button>
                    )}
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function ReportsSection() {
  const canManageReports = useAuthStore((s) => s.hasPermission("accounting.manage"));
  const [reportParams] = useSearchParams();
  const reportParam = reportParams.get("report") as ReportTab | null;
  const [reportTab, setReportTab] = useState<ReportTab>(reportParam && reportParam in REPORT_TAB_LABELS ? reportParam : "balance");
  const [asOf, setAsOf] = useState(todayStr());
  const [from, setFrom] = useState(monthAgoStr());
  const [to, setTo] = useState(todayStr());
  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [incomeCostCenterId, setIncomeCostCenterId] = useState("");
  const [ledgerCostCenterId, setLedgerCostCenterId] = useState("");
  const [showCode, setShowCode] = useState(true);
  const [byThirdParty, setByThirdParty] = useState(false);
  // Vacio = toda la empresa. Incluye sucursales desactivadas: su historia contable sigue ahi.
  const [reportBranchId, setReportBranchId] = useState("");
  const { data: reportBranches } = useQuery({ queryKey: ["branches", "all"], queryFn: listAllBranches });
  const branchFilter = reportBranchId || undefined;

  const { data: accounts } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts });
  const { data: costCenters } = useQuery({ queryKey: ["cost-centers"], queryFn: listCostCenters });
  const balanceQuery = useQuery({
    queryKey: ["accounting", "balance-sheet", asOf, byThirdParty, reportBranchId],
    queryFn: () => getBalanceSheet(asOf, byThirdParty, branchFilter),
    enabled: reportTab === "balance",
  });
  const incomeQuery = useQuery({
    queryKey: ["accounting", "income-statement", from, to, incomeCostCenterId, reportBranchId],
    queryFn: () => getIncomeStatement(from, to, incomeCostCenterId || undefined, branchFilter),
    enabled: reportTab === "income",
  });
  const cashFlowQuery = useQuery({
    queryKey: ["accounting", "cash-flow", from, to],
    queryFn: () => getCashFlow(from, to),
    enabled: reportTab === "cashflow",
  });
  const ledgerQuery = useQuery({
    queryKey: ["accounting", "ledger", ledgerAccountId, from, to, ledgerCostCenterId, reportBranchId],
    queryFn: () => getLedger(ledgerAccountId, from, to, ledgerCostCenterId || undefined, branchFilter),
    enabled: reportTab === "ledger" && !!ledgerAccountId,
  });

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(["balance", "thirdparty", "income", "cashflow", "ledger", "vat", "withholding350", "niif", "inventory"] as ReportTab[]).map((tab) => (
            <Button key={tab} size="sm" variant={reportTab === tab ? "primary" : "secondary"} onClick={() => setReportTab(tab)}>
              {REPORT_TAB_LABELS[tab]}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(reportBranches?.data.length ?? 0) > 1 && reportTab !== "cashflow" && reportTab !== "inventory" && reportTab !== "withholding350" && (
            <Select aria-label="Sucursal" value={reportBranchId} onChange={(e) => setReportBranchId(e.target.value)}>
              <option value="">Todas las sucursales</option>
              {reportBranches?.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.isActive ? "" : " (desactivada)"}
                </option>
              ))}
            </Select>
          )}
          <Button size="sm" variant="secondary" onClick={() => window.print()}>
            Imprimir
          </Button>
        </div>
      </div>
      {reportBranchId && reportTab !== "cashflow" && reportTab !== "inventory" && reportTab !== "withholding350" && (
        <p className="text-sm text-slate-500">
          Sucursal: <span className="font-medium text-slate-700">{reportBranches?.data.find((b) => b.id === reportBranchId)?.name}</span>. Solo los
          movimientos registrados en esa sucursal (ventas, compras, caja y gastos de esa sede).
        </p>
      )}

      {reportTab === "balance" && (
        <Card>
          <div className="no-print mb-4 flex flex-wrap items-end gap-4">
            <Input type="date" label="Fecha de corte" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={showCode} onChange={(e) => setShowCode(e.target.checked)} />
              Mostrar código
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={byThirdParty} onChange={(e) => setByThirdParty(e.target.checked)} />
              Con terceros (Clientes/Proveedores por cliente/proveedor)
            </label>
          </div>
          <p className="mb-2 hidden text-sm text-slate-500 print:block">Corte al {asOf}</p>
          {balanceQuery.data && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Activos ({formatCOP(balanceQuery.data.totalAssets)})</h3>
                {balanceQuery.data.assets.map((a, i) => (
                  <p key={`${a.accountId}-${a.thirdPartyName ?? i}`} className="text-sm text-slate-600">
                    {showCode ? `${a.code} ` : ""}
                    {a.name}
                    {a.thirdPartyName ? ` — ${a.thirdPartyName}` : ""}: {formatCOP(a.balance)}
                  </p>
                ))}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Pasivos ({formatCOP(balanceQuery.data.totalLiabilities)})</h3>
                {balanceQuery.data.liabilities.map((a, i) => (
                  <p key={`${a.accountId}-${a.thirdPartyName ?? i}`} className="text-sm text-slate-600">
                    {showCode ? `${a.code} ` : ""}
                    {a.name}
                    {a.thirdPartyName ? ` — ${a.thirdPartyName}` : ""}: {formatCOP(a.balance)}
                  </p>
                ))}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">
                  Patrimonio ({formatCOP(balanceQuery.data.totalEquity)})
                </h3>
                {balanceQuery.data.equity.map((a) => (
                  <p key={a.accountId} className="text-sm text-slate-600">
                    {showCode ? `${a.code} ` : ""}
                    {a.name}: {formatCOP(a.balance)}
                  </p>
                ))}
                {balanceQuery.data.priorYearsIncome !== 0 && (
                  <p className="text-sm text-slate-600">
                    Resultados de años anteriores sin cerrar: {formatCOP(balanceQuery.data.priorYearsIncome)}
                  </p>
                )}
                <p className="text-sm font-medium text-slate-700">
                  Utilidad del ejercicio {balanceQuery.data.asOf ? new Date(balanceQuery.data.asOf).toLocaleDateString("en-CA", { timeZone: "America/Bogota" }).slice(0, 4) : ""}:{" "}
                  {formatCOP(balanceQuery.data.currentYearIncome)}
                </p>
              </div>
            </div>
          )}
        </Card>
      )}

      {reportTab === "income" && (
        <Card>
          <div className="no-print mb-4 flex flex-wrap items-end gap-3">
            <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
            <Select label="Centro de costo" value={incomeCostCenterId} onChange={(e) => setIncomeCostCenterId(e.target.value)}>
              <option value="">Todos</option>
              {costCenters?.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </Select>
          </div>
          <p className="mb-2 hidden text-sm text-slate-500 print:block">Del {from} al {to}</p>
          {incomeQuery.data && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Ingresos ({formatCOP(incomeQuery.data.totalIncome)})</h3>
                {incomeQuery.data.income.map((a) => (
                  <p key={a.accountId} className="text-sm text-slate-600">
                    {a.name}: {formatCOP(a.balance)}
                  </p>
                ))}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">Gastos ({formatCOP(incomeQuery.data.totalExpenses)})</h3>
                {incomeQuery.data.expenses.map((a) => (
                  <p key={a.accountId} className="text-sm text-slate-600">
                    {a.name}: {formatCOP(a.balance)}
                  </p>
                ))}
              </div>
              <p className="col-span-2 text-sm font-semibold text-slate-900">Utilidad neta: {formatCOP(incomeQuery.data.netIncome)}</p>
            </div>
          )}
        </Card>
      )}

      {reportTab === "cashflow" && (
        <Card>
          <div className="no-print mb-4 flex flex-wrap items-end gap-3">
            <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <p className="mb-2 hidden text-sm text-slate-500 print:block">Del {from} al {to}</p>
          {cashFlowQuery.data && (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">
                  Caja — entradas {formatCOP(cashFlowQuery.data.totalCashIn)}, salidas {formatCOP(cashFlowQuery.data.totalCashOut)}, neto{" "}
                  {formatCOP(cashFlowQuery.data.netCash)}
                </h3>
                {cashFlowQuery.data.cash.map((l) => (
                  <p key={l.type} className="text-sm text-slate-600">
                    {l.type}: {formatCOP(l.total)}
                  </p>
                ))}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold text-slate-900">
                  Bancos — entradas {formatCOP(cashFlowQuery.data.totalBankIn)}, salidas {formatCOP(cashFlowQuery.data.totalBankOut)}, neto{" "}
                  {formatCOP(cashFlowQuery.data.netBank)}
                </h3>
                {cashFlowQuery.data.bank.map((l) => (
                  <p key={l.type} className="text-sm text-slate-600">
                    {l.type}: {formatCOP(l.total)}
                  </p>
                ))}
              </div>
              <p className="col-span-2 text-sm font-semibold text-slate-900">Flujo de caja neto: {formatCOP(cashFlowQuery.data.netCashFlow)}</p>
            </div>
          )}
        </Card>
      )}

      {reportTab === "thirdparty" && <TrialBalanceByThirdPartyReport branchId={branchFilter} />}
      {reportTab === "inventory" && <InventoryReconciliationReport />}
      {reportTab === "withholding350" && <WithholdingReturnReport canManage={canManageReports} />}
      {reportTab === "vat" && <VatSummaryReport branchId={branchFilter} />}
      {reportTab === "niif" && <NiifStatementsReport branchId={branchFilter} />}

      {reportTab === "ledger" && (
        <Card>
          <div className="no-print mb-4 flex flex-wrap items-end gap-3">
            <div className="w-64">
              <span className="mb-1 block text-sm font-medium text-slate-700">Cuenta</span>
              <AccountCombobox accounts={accounts?.data ?? []} value={ledgerAccountId} onChange={setLedgerAccountId} />
            </div>
            <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
            <Select label="Centro de costo" value={ledgerCostCenterId} onChange={(e) => setLedgerCostCenterId(e.target.value)}>
              <option value="">Todos los centros de costo</option>
              {costCenters?.data.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </Select>
          </div>
          <p className="mb-2 hidden text-sm text-slate-500 print:block">
            {accounts?.data.find((a) => a.id === ledgerAccountId)?.name} — Del {from} al {to}
          </p>
          {ledgerQuery.data && (
            <Table>
              <TableHead>
                <tr>
                  <Th>#</Th>
                  <Th>Fecha</Th>
                  <Th>Descripcion</Th>
                  <Th>Debito</Th>
                  <Th>Credito</Th>
                  <Th>Saldo</Th>
                </tr>
              </TableHead>
              <TableBody>
                {ledgerQuery.data.data.map((l, i) => (
                  <TableRow key={i}>
                    <Td>{l.entryNumber}</Td>
                    <Td>{l.date.slice(0, 10)}</Td>
                    <Td>{l.description}</Td>
                    <Td>{formatCOP(l.debit)}</Td>
                    <Td>{formatCOP(l.credit)}</Td>
                    <Td>{formatCOP(l.runningBalance)}</Td>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}

const MONTH_LABELS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

function PeriodsSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["accounting", "financial-periods"], queryFn: () => listFinancialPeriods() });

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const closeMutation = useMutation({
    mutationFn: () => closeFinancialPeriod(year, month),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounting", "financial-periods"] }),
  });
  const reopenMutation = useMutation({
    mutationFn: (period: { year: number; month: number }) => reopenFinancialPeriod(period.year, period.month),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["accounting", "financial-periods"] }),
  });

  return (
    <div className="space-y-6">
      <AnnualClosingCard canManage={canManage} />
      {canManage && (
        <Card title="Cerrar periodo contable">
          <p className="mb-3 text-sm text-slate-500">
            Al cerrar un periodo no se podran crear ni contabilizar comprobantes (manuales o automaticos) con fecha
            dentro de ese mes. Requiere que todos los comprobantes del mes esten publicados o anulados.
          </p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              closeMutation.mutate();
            }}
          >
            <Input label="Año" type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} required />
            <Select label="Mes" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTH_LABELS.map((label, i) => (
                <option key={label} value={i + 1}>
                  {label}
                </option>
              ))}
            </Select>
            <Button type="submit" loading={closeMutation.isPending}>
              Cerrar periodo
            </Button>
          </form>
          {closeMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(closeMutation.error as Error).message}
            </Alert>
          )}
        </Card>
      )}

      <Card title="Historial de periodos" noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <>
            <Table>
              <TableHead>
                <tr>
                  <Th>Periodo</Th>
                  <Th>Estado</Th>
                  <Th>Cerrado el</Th>
                  <Th></Th>
                </tr>
              </TableHead>
              <TableBody>
                {data?.data.map((p) => (
                  <TableRow key={p.id}>
                    <Td className="font-medium text-slate-900">
                      {MONTH_LABELS[p.month - 1]} {p.year}
                    </Td>
                    <Td>
                      <Badge tone={p.status === "CLOSED" ? "neutral" : "success"}>{p.status === "CLOSED" ? "Cerrado" : "Abierto"}</Badge>
                    </Td>
                    <Td>{p.closedAt ? p.closedAt.slice(0, 10) : "-"}</Td>
                    <Td className="text-right">
                      {canManage && p.status === "CLOSED" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={reopenMutation.isPending}
                          onClick={() => reopenMutation.mutate({ year: p.year, month: p.month })}
                        >
                          Reabrir
                        </Button>
                      )}
                    </Td>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {data?.data.length === 0 && <p className="p-4 text-sm text-slate-400">No hay periodos cerrados todavia.</p>}
          </>
        )}
      </Card>
    </div>
  );
}

const SECTIONS: { value: Section; label: string }[] = [
  { value: "accounts", label: "Plan de cuentas" },
  { value: "entries", label: "Comprobantes" },
  { value: "reports", label: "Reportes" },
  { value: "periods", label: "Cierre de periodo" },
  { value: "withholding", label: "Retenciones" },
  { value: "cost-centers", label: "Centros de costo" },
];

export function AccountingPage() {
  // ?section=reports&report=income abre directo un informe (enlaces desde la pagina Reportes).
  const [params] = useSearchParams();
  const sectionParam = params.get("section") as Section | null;
  const [section, setSection] = useState<Section>(sectionParam && SECTIONS.some((s) => s.value === sectionParam) ? sectionParam : "accounts");
  // Antes esta pagina completa (crear cuentas, comprobantes, cerrar periodos, retenciones, centros
  // de costo) no revisaba ningun permiso en el frontend -- cualquier rol logueado veia todos los
  // botones activos y solo se enteraba de que no tenia permiso al recibir un 403 del backend,
  // mismo bug que se encontro y corrigio antes en POS/Caja (ver AppLayout NAV_SECTIONS, que ya
  // ocultaba el link "Contabilidad" del menu pero no bloqueaba entrar por URL directa).
  const canRead = useAuthStore((s) => s.hasPermission("accounting.read"));
  const canManage = useAuthStore((s) => s.hasPermission("accounting.manage"));

  if (!canRead) {
    return (
      <AppLayout>
        <h1 className="mb-4 text-lg font-semibold text-slate-900">Contabilidad</h1>
        <Alert tone="warning">Tu usuario no tiene permiso para ver esta seccion.</Alert>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Contabilidad</h1>
      <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {SECTIONS.map((s) => (
          <Button key={s.value} size="sm" variant={section === s.value ? "primary" : "secondary"} onClick={() => setSection(s.value)}>
            {s.label}
          </Button>
        ))}
      </div>

      {section === "accounts" && <AccountsSection canManage={canManage} />}
      {section === "entries" && <EntriesSection canManage={canManage} />}
      {section === "reports" && <ReportsSection />}
      {section === "periods" && <PeriodsSection canManage={canManage} />}
      {section === "withholding" && <WithholdingSection canManage={canManage} />}
      {section === "cost-centers" && <CostCentersSection canManage={canManage} />}
    </AppLayout>
  );
}
