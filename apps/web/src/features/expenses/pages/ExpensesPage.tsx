import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, Plus, ScanLine } from "lucide-react";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { usePendingSupportFromUrl } from "../../suppliers/hooks/usePendingSupportFromUrl";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { calculateTax, formatCOP, round2 } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { BankAccountSelect } from "../../../components/ui/BankAccountSelect";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { PucAccountPicker } from "../../../components/ui/PucAccountPicker";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { listCostCenters } from "../../accounting/api/accounting.api";
import {
  cancelExpense,
  createExpense,
  createExpenseCategory,
  deactivateExpenseCategory,
  extractExpenseReceipt,
  listExpenseCategories,
  listExpenses,
  printExpensePdf,
  updateExpenseCategory,
} from "../api/expense.api";
import type { ExtractExpenseReceiptResult } from "../api/expense.api";

const ACCEPTED_RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // readAsDataURL da "data:<mime>;base64,<datos>" -- la API solo quiere <datos>.
    reader.onload = () => resolve((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
}

const EXPENSE_STATUS_LABEL: Record<string, string> = { REGISTERED: "Registrado", CANCELLED: "Anulado" };
const PAYMENT_METHOD_LABEL: Record<string, string> = { CASH: "Efectivo", CARD: "Tarjeta", TRANSFER: "Transferencia", CREDIT: "Crédito" };

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Utiles, papeleria y fotocopias" -> "UTILES-PAPELERIA": codigo corto propuesto para la categoria. */
function categoryCodeFrom(name: string): string {
  const words = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
  return words.slice(0, 2).join("-").slice(0, 20);
}

function CategoriesSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["expense-categories"], queryFn: listExpenseCategories });
  const [form, setForm] = useState({ code: "", name: "", accountCode: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", accountCode: "" });

  function invalidate() {
    return queryClient.invalidateQueries({ queryKey: ["expense-categories"] });
  }

  const createMutation = useMutation({
    // El codigo de la categoria no se le pide al usuario (no tiene uso contable, la cuenta PUC si):
    // se arma del nombre y se le agrega un numero si ya existe otro igual en la empresa.
    mutationFn: () => {
      const taken = new Set((data?.data ?? []).map((c) => c.code));
      const base = categoryCodeFrom(form.name) || "CATEGORIA";
      let code = base;
      for (let i = 2; taken.has(code); i++) code = `${base}-${i}`;
      return createExpenseCategory({ ...form, code });
    },
    onSuccess: () => {
      invalidate();
      setForm({ code: "", name: "", accountCode: "" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) => updateExpenseCategory(id, editForm),
    onSuccess: () => {
      invalidate();
      setEditingId(null);
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: deactivateExpenseCategory,
    onSuccess: () => invalidate(),
  });

  return (
    <div className="space-y-6">
      <Card title="Nueva categoria de gasto">
        <form
          className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <PucAccountPicker
            className="col-span-2 sm:col-span-1"
            value={form.accountCode}
            required
            onChange={(code, entry) =>
              setForm((prev) => ({
                ...prev,
                accountCode: code,
                // Al elegir de la lista, se propone el nombre si todavia esta vacio.
                name: entry && !prev.name ? entry.name : prev.name,
              }))
            }
          />
          <div className="col-span-2">
            <Input
              placeholder="Nombre (como se verá al registrar la compra)"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>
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

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Cuenta</Th>
                <Th>Nombre</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {data?.data.map((c) =>
                editingId === c.id ? (
                  <TableRow key={c.id}>
                    <Td>
                      <PucAccountPicker className="w-40" value={editForm.accountCode} onChange={(code) => setEditForm((prev) => ({ ...prev, accountCode: code }))} />
                    </Td>
                    <Td>
                      <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
                    </Td>
                    <Td>
                      <Badge tone={c.isActive ? "success" : "neutral"}>{c.isActive ? "Activa" : "Inactiva"}</Badge>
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
                    <Td className="font-mono text-slate-900">{c.accountCode}</Td>
                    <Td>{c.name}</Td>
                    <Td>
                      <Badge tone={c.isActive ? "success" : "neutral"}>{c.isActive ? "Activa" : "Inactiva"}</Badge>
                    </Td>
                    <Td className="space-x-2 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingId(c.id);
                          setEditForm({ name: c.name, accountCode: c.accountCode });
                        }}
                      >
                        Editar
                      </Button>
                      {c.isActive && (
                        <Button size="sm" variant="danger" loading={deactivateMutation.isPending} onClick={() => deactivateMutation.mutate(c.id)}>
                          Desactivar
                        </Button>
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

function ExpensesSection({ categories }: { categories: { id: string; name: string; code: string; isActive: boolean }[] }) {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const { data, isLoading } = useQuery({ queryKey: ["expenses"], queryFn: listExpenses });
  // Formulario detras de "+ Registrar gasto" (abierto si se llega con ?new=1 desde "+ Crear").
  const [searchParams, setSearchParams] = useSearchParams();
  const [showForm, setShowForm] = useState(searchParams.get("new") === "1");
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowForm(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "REGISTERED" | "CANCELLED">("REGISTERED");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data: costCenters } = useQuery({ queryKey: ["cost-centers"], queryFn: listCostCenters });

  const [form, setForm] = useState({
    expenseCategoryId: "",
    payeeName: "",
    payeeDocumentType: "NIT" as "NIT" | "CC" | "CE",
    payeeDocumentNumber: "",
    description: "",
    date: todayStr(),
    subtotal: "",
    taxPercent: "",
    paymentMethod: "CASH" as "CASH" | "CARD" | "TRANSFER",
    bankAccountId: "",
    costCenterId: "",
  });
  const subtotal = Number(form.subtotal) || 0;
  const taxTotal = round2(calculateTax(subtotal, Number(form.taxPercent) || 0));
  const total = round2(subtotal + taxTotal);

  // Lectura del soporte (foto/PDF): llena el formulario para revisar, no registra nada.
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [receiptResult, setReceiptResult] = useState<ExtractExpenseReceiptResult | null>(null);
  const [receiptTypeError, setReceiptTypeError] = useState(false);
  const extractMutation = useMutation({
    mutationFn: async (file: File) => extractExpenseReceipt(await fileToBase64(file), file.type),
    onSuccess: (result) => {
      setReceiptResult(result);
      setShowForm(true);
      const { extracted, suggestedCategory, taxRatePercent } = result;
      const details = [
        extracted.description,
        extracted.documentNumber ? `Doc. ${extracted.documentNumber}` : null,
      ].filter(Boolean);
      setForm((prev) => ({
        ...prev,
        expenseCategoryId: suggestedCategory?.id ?? prev.expenseCategoryId,
        payeeName: extracted.payeeName ?? prev.payeeName,
        payeeDocumentNumber: extracted.payeeNit ? extracted.payeeNit.replace(/[^\d-]/g, "") : prev.payeeDocumentNumber,
        description: details.length > 0 ? details.join(" · ") : prev.description,
        date: extracted.issueDate && /^\d{4}-\d{2}-\d{2}$/.test(extracted.issueDate) ? extracted.issueDate : prev.date,
        subtotal: extracted.subtotal != null ? String(extracted.subtotal) : prev.subtotal,
        taxPercent: taxRatePercent != null ? String(taxRatePercent) : prev.taxPercent,
      }));
    },
  });
  // "Causar gasto" desde Soporte por legalizar: el soporte pasa por el mismo lector (si es foto/PDF).
  const pendingSupport = usePendingSupportFromUrl((file) => {
    setShowForm(true);
    setReceiptResult(null);
    if (ACCEPTED_RECEIPT_TYPES.includes(file.type)) extractMutation.mutate(file);
  });

  function handleReceiptSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo
    if (!file) return;
    if (!ACCEPTED_RECEIPT_TYPES.includes(file.type)) {
      setReceiptTypeError(true);
      return;
    }
    setReceiptTypeError(false);
    setReceiptResult(null);
    extractMutation.mutate(file);
  }
  const receiptTotal = receiptResult?.extracted.total ?? null;
  const totalMismatch = receiptTotal != null && Math.abs(receiptTotal - total) > 1;

  const createMutation = useMutation({
    mutationFn: () =>
      createExpense({
        branchId: user!.branchId!,
        expenseCategoryId: form.expenseCategoryId,
        payeeName: form.payeeName,
        ...(form.payeeDocumentNumber ? { payeeDocumentType: form.payeeDocumentType, payeeDocumentNumber: form.payeeDocumentNumber } : {}),
        description: form.description || undefined,
        date: form.date,
        subtotal,
        taxTotal,
        total,
        paymentMethod: form.paymentMethod,
        bankAccountId: form.paymentMethod === "CASH" ? undefined : form.bankAccountId || undefined,
        costCenterId: form.costCenterId || undefined,
      }),
    onSuccess: (expense) => {
      void pendingSupport.markPosted("EXPENSE", expense.id, expense.payeeName.slice(0, 120));
      queryClient.invalidateQueries({ queryKey: ["expenses"] });
      setReceiptResult(null);
      setShowForm(false);
      setForm({
        expenseCategoryId: "",
        payeeName: "",
        payeeDocumentType: "NIT",
        payeeDocumentNumber: "",
        description: "",
        date: todayStr(),
        subtotal: "",
        taxPercent: "",
        paymentMethod: "CASH",
        bankAccountId: "",
        costCenterId: "",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelExpense,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["expenses"] }),
  });
  const printMutation = useMutation({ mutationFn: printExpensePdf });

  function categoryName(id: string): string {
    return categories.find((c) => c.id === id)?.name ?? id;
  }

  function costCenterName(id: string | null): string {
    if (!id) return "-";
    return costCenters?.data.find((c) => c.id === id)?.name ?? id;
  }

  const all = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = all.filter((e) => {
    if (term) {
      const haystack = `${e.payeeName} ${e.payeeDocumentNumber ?? ""} ${e.description ?? ""} ${categoryName(e.expenseCategoryId)}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    if (categoryFilter && e.expenseCategoryId !== categoryFilter) return false;
    if (statusFilter !== "all" && e.status !== statusFilter) return false;
    const day = e.date.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
  const monthPrefix = todayStr().slice(0, 7);
  const monthTotal = all.filter((e) => e.status === "REGISTERED" && e.date.slice(0, 7) === monthPrefix).reduce((sum, e) => sum + e.total, 0);
  const filteredTotal = filtered.filter((e) => e.status === "REGISTERED").reduce((sum, e) => sum + e.total, 0);
  const activeFilters: ActiveFilter[] = [];
  if (statusFilter !== "all") activeFilters.push({ label: `Estado: ${statusFilter === "REGISTERED" ? "Registrados" : "Anulados"}`, onRemove: () => setStatusFilter("all") });
  if (categoryFilter) activeFilters.push({ label: `Categoría: ${categoryName(categoryFilter)}`, onRemove: () => setCategoryFilter("") });
  if (from) activeFilters.push({ label: `Desde ${from}`, onRemove: () => setFrom("") });
  if (to) activeFilters.push({ label: `Hasta ${to}`, onRemove: () => setTo("") });

  function exportExpenses() {
    const rows: unknown[][] = [
      ["Fecha", "Categoría", "Pagado a", "Documento", "Descripción", "Subtotal", "IVA", "Total", "Método", "Centro de costo", "Estado"],
      ...filtered.map((e) => [
        e.date.slice(0, 10),
        categoryName(e.expenseCategoryId),
        e.payeeName,
        e.payeeDocumentNumber ? `${e.payeeDocumentType ?? ""} ${e.payeeDocumentNumber}`.trim() : "",
        e.description ?? "",
        e.subtotal,
        e.taxTotal,
        e.total,
        PAYMENT_METHOD_LABEL[e.paymentMethod] ?? e.paymentMethod,
        e.costCenterId ? costCenterName(e.costCenterId) : "",
        EXPENSE_STATUS_LABEL[e.status] ?? e.status,
      ]),
    ];
    return downloadWorkbook("gastos.xlsx", "Gastos", rows, [11, 24, 32, 16, 36, 14, 12, 14, 13, 18, 11]);
  }

  return (
    <div className="space-y-6">
      {pendingSupport.banner}
      <PageHeader
        title="Gastos"
        subtitle={`${formatCOP(monthTotal)} en gastos este mes · ${all.length} gastos registrados`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportExpenses()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            <Button
              variant="secondary"
              loading={extractMutation.isPending}
              onClick={() => receiptInputRef.current?.click()}
              title="Foto o PDF del recibo o factura del gasto: se llena el formulario y la categoría sugerida. Revise siempre antes de registrar."
            >
              <ScanLine size={16} aria-hidden="true" />
              Leer soporte (foto/PDF)
            </Button>
            <Button onClick={() => setShowForm((v) => !v)}>
              <Plus size={16} aria-hidden="true" />
              Registrar gasto
            </Button>
          </>
        }
      />
      <div>
        <input ref={receiptInputRef} type="file" accept={ACCEPTED_RECEIPT_TYPES.join(",")} className="hidden" onChange={handleReceiptSelected} />
        {receiptTypeError && (
          <Alert tone="danger" className="mt-3">
            Ese tipo de archivo no se puede leer. Sube una foto (JPG/PNG/WEBP) o un PDF.
          </Alert>
        )}
        {extractMutation.isError && (
          <Alert tone="danger" className="mt-3">
            {(extractMutation.error as Error).message}
          </Alert>
        )}
        {receiptResult && (
          <div className="mt-3 space-y-2">
            {receiptResult.suggestedCategory ? (
              <Alert tone="success">
                Categoría sugerida: {receiptResult.suggestedCategory.name}. Revisa el resto de los datos abajo.
              </Alert>
            ) : (
              <Alert tone="warning">No se pudo sugerir una categoría -- elígela a mano abajo.</Alert>
            )}
            {receiptTotal != null && (
              <p className="text-sm text-slate-600">
                Total del soporte: <span className="font-semibold">{formatCOP(receiptTotal)}</span>
              </p>
            )}
            {totalMismatch && (
              <Alert tone="warning">
                El total del formulario ({formatCOP(total)}) no coincide con el del soporte. Revisa el subtotal y el IVA %.
              </Alert>
            )}
            {receiptResult.extracted.warnings.length > 0 && (
              <Alert tone="warning">
                <ul className="list-disc pl-4">
                  {receiptResult.extracted.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
          </div>
        )}
      </div>

      {showForm && (
      <Card title="Registrar gasto" actions={<Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cerrar</Button>}>
        <form
          className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Select value={form.expenseCategoryId} onChange={(e) => setForm({ ...form, expenseCategoryId: e.target.value })} required>
            <option value="">Categoria...</option>
            {categories
              .filter((c) => c.isActive)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </Select>
          <Input
            placeholder="Pagado a (arrendador, empresa...)"
            value={form.payeeName}
            onChange={(e) => setForm({ ...form, payeeName: e.target.value })}
            required
          />
          <div className="flex gap-2" title="Para reportar el gasto identificado en la exogena (formato 1001)">
            <Select className="w-24" value={form.payeeDocumentType} onChange={(e) => setForm({ ...form, payeeDocumentType: e.target.value as "NIT" | "CC" | "CE" })}>
              <option value="NIT">NIT</option>
              <option value="CC">CC</option>
              <option value="CE">CE</option>
            </Select>
            <Input placeholder="Documento (opcional)" value={form.payeeDocumentNumber} onChange={(e) => setForm({ ...form, payeeDocumentNumber: e.target.value })} />
          </div>
          <Input placeholder="Descripcion (opcional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
          <Input
            type="number"
            placeholder="Subtotal (sin IVA)"
            value={form.subtotal}
            onChange={(e) => setForm({ ...form, subtotal: e.target.value })}
            required
          />
          <Input
            type="number"
            min={0}
            max={100}
            step="any"
            placeholder="IVA % (ej. 19)"
            value={form.taxPercent}
            onChange={(e) => setForm({ ...form, taxPercent: e.target.value })}
          />
          <Select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as "CASH" | "CARD" | "TRANSFER" })}>
            <option value="CASH">Efectivo</option>
            <option value="CARD">Tarjeta</option>
            <option value="TRANSFER">Transferencia</option>
          </Select>
          <BankAccountSelect method={form.paymentMethod} value={form.bankAccountId} onChange={(bankAccountId) => setForm({ ...form, bankAccountId })} />
          <Select value={form.costCenterId} onChange={(e) => setForm({ ...form, costCenterId: e.target.value })}>
            <option value="">Sin centro de costo</option>
            {costCenters?.data
              .filter((c) => c.isActive)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
          </Select>
          <p className="col-span-2 text-sm text-slate-500 sm:col-span-4">
            Subtotal: {formatCOP(subtotal)} · IVA: {formatCOP(taxTotal)} · <span className="font-semibold text-slate-700">Total: {formatCOP(total)}</span>
          </p>
          <Button type="submit" loading={createMutation.isPending}>
            Registrar: {formatCOP(total)}
          </Button>
        </form>
        {createMutation.isError && (
          <Alert tone="danger" className="mt-2">
            {(createMutation.error as Error).message}
          </Alert>
        )}
      </Card>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por beneficiario, NIT, descripción o categoría…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <Select label="Categoría" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">Todas</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select label="Estado" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                <option value="all">Todos</option>
                <option value="REGISTERED">Registrados</option>
                <option value="CANCELLED">Anulados</option>
              </Select>
              <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
            </>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {all.length === 0 ? "Todavía no hay gastos registrados." : "Ningún gasto coincide con la búsqueda."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Fecha</Th>
                <Th>Pagado a</Th>
                <Th>Categoría</Th>
                <Th className="text-right">Total</Th>
                <Th>Método</Th>
                <Th>Centro de costo</Th>
                <Th>Estado</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {filtered.map((e) => (
                <TableRow key={e.id}>
                  <Td className="whitespace-nowrap tabular-nums text-slate-600">{e.date.slice(0, 10)}</Td>
                  <Td>
                    <div className="font-medium text-slate-900">{e.payeeName}</div>
                    {e.description && <div className="max-w-xs truncate text-xs text-slate-600">{e.description}</div>}
                  </Td>
                  <Td>{categoryName(e.expenseCategoryId)}</Td>
                  <Td className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">
                    {formatCOP(e.total)}
                    {e.taxTotal > 0 && <div className="text-xs font-normal text-slate-600">IVA {formatCOP(e.taxTotal)}</div>}
                  </Td>
                  <Td>{PAYMENT_METHOD_LABEL[e.paymentMethod] ?? e.paymentMethod}</Td>
                  <Td>{costCenterName(e.costCenterId)}</Td>
                  <Td>
                    <Badge tone={e.status === "CANCELLED" ? "danger" : "neutral"}>{EXPENSE_STATUS_LABEL[e.status] ?? e.status}</Badge>
                  </Td>
                  <Td className="space-x-2 text-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => printMutation.mutate(e.id)}
                      loading={printMutation.isPending && printMutation.variables === e.id}
                    >
                      Imprimir
                    </Button>
                    {e.status === "REGISTERED" && (
                      <Button size="sm" variant="danger" onClick={() => cancelMutation.mutate(e.id)} loading={cancelMutation.isPending}>
                        Cancelar
                      </Button>
                    )}
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isLoading && all.length > 0 && (
          <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Mostrando {filtered.length} de {all.length} gastos
            </span>
            <span className="font-medium text-slate-800">Total registrado del filtro: {formatCOP(filteredTotal)}</span>
          </div>
        )}
      </Card>
    </div>
  );
}

type Section = "categories" | "expenses";

export function ExpensesPage() {
  const [section, setSection] = useState<Section>("expenses");
  const { data: categories } = useQuery({ queryKey: ["expense-categories"], queryFn: listExpenseCategories });

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Gastos operativos</h1>
      <ModuleTabs
        label="Gastos operativos"
        value={section}
        onChange={setSection}
        tabs={[
          { value: "expenses", label: "Gastos" },
          { value: "categories", label: "Categorías" },
        ]}
      />

      {section === "expenses" && <ExpensesSection categories={categories?.data ?? []} />}
      {section === "categories" && <CategoriesSection />}
    </AppLayout>
  );
}
