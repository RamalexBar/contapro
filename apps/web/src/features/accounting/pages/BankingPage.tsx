import { Fragment, useEffect, useRef, useState, type ChangeEvent } from "react";
import { ArrowRight, Download, Landmark, Plus, ScanLine } from "lucide-react";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { downloadWorkbook } from "../../../lib/spreadsheet";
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
import { EmptyState } from "../../../components/ui/EmptyState";
import { getTrialBalanceByThirdParty, listAccounts } from "../api/accounting.api";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { TransfersSection } from "../components/TransfersSection";
import {
  closeBankReconciliation,
  createBankAccount,
  linkBankLedgerAccount,
  setPrimaryBankAccount,
  extractBankStatement,
  getSuggestedBankReconciliationMatches,
  listBankAccounts,
  listBankReconciliations,
  listBankTransactions,
  matchBankReconciliationItem,
  registerBankTransaction,
  startBankReconciliation,
  type ExtractedBankStatement,
} from "../api/banking.api";

const RECONCILIATION_STATUS_LABEL: Record<string, string> = { IN_PROGRESS: "En progreso", COMPLETED: "Cerrada" };
const ACCEPTED_STATEMENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // FileReader.readAsDataURL da "data:<mime>;base64,<datos>" -- la API solo quiere <datos>.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
}

const ACCOUNT_TYPE_LABEL: Record<string, string> = { AHORROS: "Ahorros", CORRIENTE: "Corriente" };

function BankAccountsSection({ canManage, onOpenAccount }: { canManage: boolean; onOpenAccount: (id: string) => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  const { data: chart } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts, retry: false });
  // BankAccount.currentBalance no lo actualiza nada (siempre 0): el saldo real es el de la
  // subcuenta contable 1110xx de cada banco, desde el balance de prueba de toda la historia
  // (misma consulta que el estado de cuenta por tercero, asi se comparte la cache).
  const today = todayStr();
  const { data: balances, isLoading: loadingBalances } = useQuery({
    queryKey: ["accounting", "trial-balance-third-party", "2000-01-01", today, ""],
    queryFn: () => getTrialBalanceByThirdParty("2000-01-01", today),
  });
  const ledgerBalance = (ledgerAccountId: string | null): number | null => {
    if (!ledgerAccountId || !balances) return null;
    return balances.accounts.find((r) => r.accountId === ledgerAccountId)?.closing ?? 0;
  };
  const emptyForm = { bankName: "", accountNumber: "", accountType: "AHORROS", ledgerAccountId: "" };
  const [form, setForm] = useState(emptyForm);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkLedgerId, setLinkLedgerId] = useState("");
  const [showForm, setShowForm] = useState(false);

  // Subcuentas de 1110 Bancos que todavia no estan amarradas a ningun banco.
  const linkedIds = new Set((data?.data ?? []).map((b) => b.ledgerAccountId).filter(Boolean));
  const freeBankLedgers = (chart?.data ?? [])
    .filter((a) => a.code.startsWith("1110") && a.code.length > 4 && a.isActive && !linkedIds.has(a.id))
    .sort((a, b) => a.code.localeCompare(b.code));

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["banking", "accounts"] });
    queryClient.invalidateQueries({ queryKey: ["accounting", "accounts"] });
  };

  const createMutation = useMutation({
    mutationFn: () => createBankAccount({ ...form, ledgerAccountId: form.ledgerAccountId || undefined }),
    onSuccess: () => {
      refresh();
      setForm(emptyForm);
      setShowForm(false);
    },
  });
  const linkMutation = useMutation({
    mutationFn: (id: string) => linkBankLedgerAccount(id, linkLedgerId || undefined),
    onSuccess: () => {
      refresh();
      setLinkingId(null);
      setLinkLedgerId("");
    },
  });
  const primaryMutation = useMutation({ mutationFn: setPrimaryBankAccount, onSuccess: refresh });
  const error = createMutation.error ?? linkMutation.error ?? primaryMutation.error;

  const accounts = data?.data ?? [];
  // Como "Cajas y bancos" de Siigo: saldo en libros de cada cuenta de caja (1105), bancos (1110) y
  // cuentas de ahorro (1120) con saldo, este o no registrada como cuenta bancaria en Contapro.
  const cashRows = (balances?.accounts ?? [])
    .filter((r) => /^(1105|1110|1120)/.test(r.code) && Math.abs(r.closing) >= 0.01)
    .sort((a, b) => a.code.localeCompare(b.code));
  const cashTotal = cashRows.reduce((sum, r) => sum + r.closing, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cajas y bancos"
        subtitle={balances ? `Total en caja y bancos según la contabilidad: ${formatCOP(cashTotal)}` : undefined}
        actions={
          canManage && (
            <Button onClick={() => setShowForm((v) => !v)}>
              <Plus size={16} aria-hidden="true" />
              Nueva cuenta bancaria
            </Button>
          )
        }
      />
      {canManage && showForm && (
        <Card title="Nueva cuenta bancaria" actions={<Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cerrar</Button>}>
          <p className="mb-3 text-sm text-slate-500">
            Cada banco queda amarrado a su propia subcuenta contable (111005, 111010...): todo lo que se cobre o pague por ese banco se
            contabiliza ahi solo, sin comprobantes manuales.
          </p>
          <form
            className="grid grid-cols-1 gap-3 sm:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <label className="text-xs font-medium text-slate-600">
              Banco
              <Input placeholder="Ej. Bancolombia" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} required />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Numero de cuenta
              <Input placeholder="Ej. 123-456789-01" value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} required />
            </label>
            <label className="text-xs font-medium text-slate-600">
              Tipo
              <Select value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })}>
                <option value="AHORROS">Ahorros</option>
                <option value="CORRIENTE">Corriente</option>
              </Select>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Subcuenta contable
              <Select value={form.ledgerAccountId} onChange={(e) => setForm({ ...form, ledgerAccountId: e.target.value })}>
                <option value="">Crear una nueva (recomendado)</option>
                {freeBankLedgers.map((a) => (
                  <option key={a.id} value={a.id}>
                    Usar {a.code} {a.name}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-end">
              <Button type="submit" className="w-full" loading={createMutation.isPending}>
                Crear
              </Button>
            </div>
          </form>
        </Card>
      )}

      {error && <Alert tone="danger">{(error as Error).message}</Alert>}

      {loadingBalances ? (
        <Spinner />
      ) : (
        cashRows.length > 0 && (
          <Card noPadding>
            <Table>
              <TableHead>
                <tr>
                  <Th>Código cuenta contable</Th>
                  <Th>Caja / cuenta bancaria</Th>
                  <Th className="text-right">Saldo</Th>
                </tr>
              </TableHead>
              <TableBody>
                {cashRows.map((r) => (
                  <TableRow key={r.accountId}>
                    <Td className="font-mono text-slate-600">{r.code}</Td>
                    <Td className="text-slate-900">{r.name}</Td>
                    <Td className={`text-right font-medium tabular-nums ${r.closing < 0 ? "text-danger-700" : "text-slate-900"}`}>{formatCOP(r.closing)}</Td>
                  </TableRow>
                ))}
                <TableRow>
                  <Td />
                  <Td className="font-semibold text-slate-900">Total general</Td>
                  <Td className="text-right font-semibold tabular-nums text-slate-900">{formatCOP(cashTotal)}</Td>
                </TableRow>
              </TableBody>
            </Table>
          </Card>
        )
      )}

      <h2 className="text-sm font-semibold text-slate-700">Cuentas bancarias registradas</h2>
      {isLoading ? (
        <Spinner />
      ) : accounts.length === 0 ? (
        <Card>
          <EmptyState title="No hay cuentas bancarias registradas" />
          <p className="mt-2 text-center text-xs text-slate-600">
            Registre cada banco para elegirlo al cobrar y pagar, ver sus movimientos y conciliarlo con el extracto.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {accounts.map((a) => (
            <div key={a.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                    <Landmark size={20} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">{a.bankName}</div>
                    <div className="text-xs text-slate-600">
                      {ACCOUNT_TYPE_LABEL[a.accountType] ?? a.accountType} · {a.accountNumber}
                    </div>
                  </div>
                </div>
                {a.isPrimary && <Badge tone="success">Principal</Badge>}
              </div>
              <div className="mt-4">
                <div className="text-xs text-slate-600" title="Saldo de la subcuenta contable del banco a hoy, según los comprobantes registrados">
                  Saldo en libros
                </div>
                {(() => {
                  const balance = ledgerBalance(a.ledgerAccountId);
                  if (balance === null)
                    return <div className="text-sm text-slate-500">{loadingBalances && a.ledgerAccountId ? "Calculando…" : "Sin subcuenta propia"}</div>;
                  return (
                    <div className={`text-2xl font-semibold tabular-nums ${balance < 0 ? "text-danger-700" : "text-slate-900"}`}>{formatCOP(balance)}</div>
                  );
                })()}
              </div>
              <div className="mt-3 text-xs">
                {a.ledgerAccountCode ? (
                  <span className="text-slate-600">
                    Cuenta contable <span className="font-mono">{a.ledgerAccountCode}</span> {a.ledgerAccountName}
                  </span>
                ) : linkingId === a.id ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <Select value={linkLedgerId} onChange={(e) => setLinkLedgerId(e.target.value)}>
                      <option value="">Crear una nueva</option>
                      {freeBankLedgers.map((l) => (
                        <option key={l.id} value={l.id}>
                          Usar {l.code} {l.name}
                        </option>
                      ))}
                    </Select>
                    <Button size="sm" loading={linkMutation.isPending} onClick={() => linkMutation.mutate(a.id)}>
                      Guardar
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setLinkingId(null)}>
                      Cancelar
                    </Button>
                  </span>
                ) : (
                  <span className="text-warning-700">Sin subcuenta: sus movimientos quedan en 1110 Bancos</span>
                )}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                <Button
                  size="sm"
                  variant="ghost"
                  className="whitespace-nowrap !bg-brand-50 !text-brand-700 hover:!bg-brand-100"
                  onClick={() => onOpenAccount(a.id)}
                >
                  Ver movimientos
                  <ArrowRight size={14} aria-hidden="true" />
                </Button>
                {canManage && !a.ledgerAccountId && linkingId !== a.id && (
                  <Button size="sm" variant="secondary" onClick={() => setLinkingId(a.id)}>
                    Amarrar a subcuenta
                  </Button>
                )}
                {canManage && a.ledgerAccountId && !a.isPrimary && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={primaryMutation.isPending && primaryMutation.variables === a.id}
                    onClick={() => primaryMutation.mutate(a.id)}
                    title="Ahí caen los movimientos automáticos que no eligen banco (ventas con tarjeta, pago del 350...)"
                  >
                    Hacer principal
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-slate-500">
        El banco <b>principal</b> recibe lo que Contapro contabiliza solo sin elegir banco (ventas con tarjeta, pago de retenciones,
        comisiones). En cobros, pagos a proveedores y gastos usted elige el banco cuando el pago no es en efectivo.
      </p>
    </div>
  );
}

function BankTransactionsSection({
  canManage,
  bankAccountId,
  setBankAccountId,
}: {
  canManage: boolean;
  bankAccountId: string;
  setBankAccountId: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { data: accounts } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  // Sin cuenta elegida: se abre la principal (o la unica), en vez de una pantalla vacia.
  useEffect(() => {
    if (bankAccountId || !accounts?.data.length) return;
    setBankAccountId((accounts.data.find((a) => a.isPrimary) ?? accounts.data[0]!).id);
  }, [accounts, bankAccountId, setBankAccountId]);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"" | "CREDIT" | "DEBIT">("");
  const [reconciledFilter, setReconciledFilter] = useState<"" | "yes" | "no">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data: transactions, isLoading: loadingTransactions } = useQuery({
    queryKey: ["banking", "transactions", bankAccountId],
    queryFn: () => listBankTransactions(bankAccountId),
    enabled: !!bankAccountId,
  });

  const [form, setForm] = useState({ date: todayStr(), description: "", amount: "", type: "CREDIT" as "DEBIT" | "CREDIT" });
  const createMutation = useMutation({
    mutationFn: () => registerBankTransaction(bankAccountId, { ...form, amount: Number(form.amount) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["banking", "transactions", bankAccountId] });
      setForm({ date: todayStr(), description: "", amount: "", type: "CREDIT" });
      setShowForm(false);
    },
  });

  const [extractResult, setExtractResult] = useState<ExtractedBankStatement | null>(null);
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  const [fileTypeError, setFileTypeError] = useState(false);
  const statementFileInputRef = useRef<HTMLInputElement>(null);

  const extractMutation = useMutation({
    mutationFn: async (file: File) => {
      const fileBase64 = await fileToBase64(file);
      return extractBankStatement(fileBase64, file.type);
    },
    onSuccess: (result) => {
      setExtractResult(result);
      setSelectedRows(new Set(result.transactions.map((_, i) => i)));
    },
  });

  function handleStatementFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo si se corrige algo y se reintenta
    if (!file) return;
    if (!ACCEPTED_STATEMENT_TYPES.includes(file.type)) {
      setFileTypeError(true);
      return;
    }
    setFileTypeError(false);
    setExtractResult(null);
    extractMutation.mutate(file);
  }

  function toggleRow(i: number) {
    setSelectedRows((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  }

  // Registra cada movimiento seleccionado con el mismo endpoint del formulario manual de abajo
  // (POST /bank-accounts/:id/transactions) -- no hay (ni hace falta) un endpoint de creacion
  // masiva propio, es la misma operacion repetida N veces con el usuario ya habiendo revisado
  // cada fila antes de confirmar.
  const importMutation = useMutation({
    mutationFn: async () => {
      const rows = extractResult?.transactions.filter((_, i) => selectedRows.has(i)) ?? [];
      for (const row of rows) {
        await registerBankTransaction(bankAccountId, row);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["banking", "transactions", bankAccountId] });
      setExtractResult(null);
      setSelectedRows(new Set());
    },
  });

  const account = accounts?.data.find((a) => a.id === bankAccountId);
  const allTx = transactions?.data ?? [];
  const term = search.trim().toLowerCase();
  const filteredTx = allTx.filter((t) => {
    if (term && !t.description.toLowerCase().includes(term) && !String(t.amount).includes(term)) return false;
    if (typeFilter && t.type !== typeFilter) return false;
    if (reconciledFilter === "yes" && !t.reconciled) return false;
    if (reconciledFilter === "no" && t.reconciled) return false;
    const day = t.date.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
  const totalIn = filteredTx.filter((t) => t.type === "CREDIT").reduce((sum, t) => sum + t.amount, 0);
  const totalOut = filteredTx.filter((t) => t.type === "DEBIT").reduce((sum, t) => sum + t.amount, 0);
  const pendingCount = allTx.filter((t) => !t.reconciled).length;
  const activeFilters: ActiveFilter[] = [];
  if (typeFilter) activeFilters.push({ label: typeFilter === "CREDIT" ? "Entradas" : "Salidas", onRemove: () => setTypeFilter("") });
  if (reconciledFilter) activeFilters.push({ label: reconciledFilter === "yes" ? "Conciliados" : "Sin conciliar", onRemove: () => setReconciledFilter("") });
  if (from) activeFilters.push({ label: `Desde ${from}`, onRemove: () => setFrom("") });
  if (to) activeFilters.push({ label: `Hasta ${to}`, onRemove: () => setTo("") });

  function exportTransactions() {
    const rows: unknown[][] = [
      ["Fecha", "Descripción", "Entrada", "Salida", "Conciliado"],
      ...filteredTx.map((t) => [
        t.date.slice(0, 10),
        t.description,
        t.type === "CREDIT" ? t.amount : "",
        t.type === "DEBIT" ? t.amount : "",
        t.reconciled ? "Sí" : "No",
      ]),
    ];
    const name = account ? `movimientos-${account.bankName}-${account.accountNumber}`.replace(/[^\w-]+/g, "-") : "movimientos";
    return downloadWorkbook(`${name}.xlsx`, "Movimientos", rows, [11, 50, 15, 15, 11]);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Movimientos bancarios"
        subtitle={
          account ? (
            <>
              {account.bankName} {account.accountNumber} · {allTx.length} movimientos registrados
              {pendingCount > 0 && <span className="text-warning-700"> · {pendingCount} sin conciliar</span>}
            </>
          ) : undefined
        }
        actions={
          bankAccountId && (
            <>
              <Button variant="secondary" onClick={() => void exportTransactions()} disabled={filteredTx.length === 0}>
                <Download size={16} className="text-success-700" aria-hidden="true" />
                Descargar Excel
              </Button>
              {canManage && (
                <Button
                  variant="secondary"
                  loading={extractMutation.isPending}
                  onClick={() => statementFileInputRef.current?.click()}
                  title="Foto o PDF del extracto: se listan los movimientos encontrados para revisarlos antes de registrarlos"
                >
                  <ScanLine size={16} aria-hidden="true" />
                  Leer extracto (foto/PDF)
                </Button>
              )}
              {canManage && (
                <Button onClick={() => setShowForm((v) => !v)}>
                  <Plus size={16} aria-hidden="true" />
                  Registrar movimiento
                </Button>
              )}
            </>
          )
        }
      />
      <Select label="Cuenta bancaria" className="max-w-md" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
        <option value="">Seleccionar cuenta bancaria...</option>
        {accounts?.data.map((a) => (
          <option key={a.id} value={a.id}>
            {a.bankName} {a.accountNumber}
            {a.isPrimary ? " (principal)" : ""}
          </option>
        ))}
      </Select>

      {bankAccountId && canManage && showForm && (
        <Card title="Registrar movimiento" actions={<Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cerrar</Button>}>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
            <Input
              placeholder="Descripcion"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              required
            />
            <Input
              type="number"
              placeholder="Monto"
              value={form.amount}
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
              required
            />
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "DEBIT" | "CREDIT" })}>
              <option value="CREDIT">Entrada (crédito)</option>
              <option value="DEBIT">Salida (débito)</option>
            </Select>
            <Button type="submit" loading={createMutation.isPending}>
              Registrar
            </Button>
          </form>
        </Card>
      )}

      <input
        ref={statementFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={handleStatementFileSelected}
      />
      {bankAccountId && canManage && (fileTypeError || extractMutation.isError || extractResult) && (
        <Card title="Movimientos leídos del extracto">
          <p className="mb-3 text-sm text-slate-600">Revise, desmarque los que no correspondan y confirme para registrarlos.</p>

          {fileTypeError && (
            <Alert tone="danger" className="mt-3">
              Ese tipo de archivo no se puede leer. Sube una foto (JPG/PNG/WEBP) o un PDF.
            </Alert>
          )}
          {extractMutation.isError && (
            <Alert tone="danger" className="mt-3">
              {(extractMutation.error as Error).message}
            </Alert>
          )}

          {extractResult && (
            <div className="mt-3 space-y-2">
              {extractResult.warnings.map((w, i) => (
                <Alert key={i} tone="warning">
                  {w}
                </Alert>
              ))}

              {extractResult.transactions.length === 0 ? (
                <Alert tone="warning">No se identifico ningun movimiento en el archivo.</Alert>
              ) : (
                <>
                  <Table>
                    <TableHead>
                      <tr>
                        <Th></Th>
                        <Th>Fecha</Th>
                        <Th>Descripcion</Th>
                        <Th>Tipo</Th>
                        <Th>Monto</Th>
                      </tr>
                    </TableHead>
                    <TableBody>
                      {extractResult.transactions.map((t, i) => (
                        <TableRow key={i}>
                          <Td>
                            <input type="checkbox" checked={selectedRows.has(i)} onChange={() => toggleRow(i)} />
                          </Td>
                          <Td>{t.date}</Td>
                          <Td>{t.description}</Td>
                          <Td>{t.type === "CREDIT" ? "Entrada" : "Salida"}</Td>
                          <Td>{formatCOP(t.amount)}</Td>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Button
                    type="button"
                    className="mt-3"
                    loading={importMutation.isPending}
                    disabled={selectedRows.size === 0}
                    onClick={() => importMutation.mutate()}
                  >
                    Importar seleccionados ({selectedRows.size})
                  </Button>
                  {importMutation.isError && (
                    <Alert tone="danger" className="mt-2">
                      {(importMutation.error as Error).message}
                    </Alert>
                  )}
                </>
              )}
            </div>
          )}
        </Card>
      )}

      {bankAccountId && (
        <Card noPadding>
          <ListToolbar
            search={search}
            onSearch={setSearch}
            placeholder="Buscar por descripción o valor…"
            activeFilters={activeFilters}
            filtersOpen={filtersOpen}
            onToggleFilters={() => setFiltersOpen((v) => !v)}
            filters={
              <>
                <Select label="Tipo" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}>
                  <option value="">Entradas y salidas</option>
                  <option value="CREDIT">Solo entradas</option>
                  <option value="DEBIT">Solo salidas</option>
                </Select>
                <Select label="Conciliación" value={reconciledFilter} onChange={(e) => setReconciledFilter(e.target.value as typeof reconciledFilter)}>
                  <option value="">Todos</option>
                  <option value="no">Sin conciliar</option>
                  <option value="yes">Conciliados</option>
                </Select>
                <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
                <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
              </>
            }
          />
          {loadingTransactions ? (
            <Spinner />
          ) : filteredTx.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-600">
              {allTx.length === 0 ? "Esta cuenta no tiene movimientos registrados." : "Ningún movimiento coincide con la búsqueda."}
            </p>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Descripción</Th>
                  <Th className="text-right">Entrada</Th>
                  <Th className="text-right">Salida</Th>
                  <Th>Conciliado</Th>
                </tr>
              </TableHead>
              <TableBody>
                {filteredTx.map((t) => (
                  <TableRow key={t.id}>
                    <Td className="whitespace-nowrap tabular-nums text-slate-600">{t.date.slice(0, 10)}</Td>
                    <Td>
                      <div className="text-slate-900">{t.description}</div>
                      {/* El id se pide al conciliar a mano (Conciliaciones -> emparejar). */}
                      <div className="font-mono text-[11px] text-slate-400" title="Id del movimiento, para emparejarlo a mano en Conciliaciones">
                        {t.id}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap text-right font-medium tabular-nums text-success-700">
                      {t.type === "CREDIT" ? formatCOP(t.amount) : ""}
                    </Td>
                    <Td className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">
                      {t.type === "DEBIT" ? formatCOP(t.amount) : ""}
                    </Td>
                    <Td>
                      <Badge tone={t.reconciled ? "success" : "neutral"}>{t.reconciled ? "Sí" : "No"}</Badge>
                    </Td>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          {allTx.length > 0 && (
            <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
              <span>
                Mostrando {filteredTx.length} de {allTx.length} movimientos
              </span>
              <span>
                Entradas <span className="font-medium text-success-700">{formatCOP(totalIn)}</span> · Salidas{" "}
                <span className="font-medium text-slate-800">{formatCOP(totalOut)}</span>
              </span>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function SuggestedMatchesList({
  reconciliationId,
  onConfirm,
  confirming,
  canManage,
}: {
  reconciliationId: string;
  onConfirm: (bankTransactionId: string, journalEntryLineId: string) => void;
  confirming: boolean;
  canManage: boolean;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["banking", "suggested-matches", reconciliationId],
    queryFn: () => getSuggestedBankReconciliationMatches(reconciliationId),
  });

  const suggestions = data?.data ?? [];

  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-slate-500">Sugerencias de conciliacion</p>
      {isLoading ? (
        <Spinner />
      ) : suggestions.length === 0 ? (
        <p className="text-xs text-slate-400">Sin sugerencias por ahora (monto exacto dentro de &plusmn;5 dias).</p>
      ) : (
        <div className="space-y-2">
          {suggestions.map((s) => (
            <div
              key={`${s.bankTransactionId}-${s.journalEntryLineId}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2"
            >
              <div className="text-xs text-slate-600">
                <span className="font-medium text-slate-900">{formatCOP(s.amount)}</span> &middot; banco {s.bankTransactionDate.slice(0, 10)}{" "}
                &middot; comprobante #{s.journalEntryNumber} ({s.journalEntryDate.slice(0, 10)})
                {s.daysApart > 0 && <span> &middot; {s.daysApart} dia(s) de diferencia</span>}
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={s.confidence === "EXACT" ? "success" : "warning"}>{s.confidence === "EXACT" ? "Exacta" : "Probable"}</Badge>
                {canManage && (
                  <Button size="sm" onClick={() => onConfirm(s.bankTransactionId, s.journalEntryLineId)} loading={confirming}>
                    Confirmar
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReconciliationsSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data: accounts } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  const { data: reconciliations, isLoading } = useQuery({
    queryKey: ["banking", "reconciliations"],
    queryFn: listBankReconciliations,
  });

  const [form, setForm] = useState({
    bankAccountId: "",
    periodStart: todayStr(),
    periodEnd: todayStr(),
    statementBalance: "",
    bookBalance: "",
  });
  const startMutation = useMutation({
    mutationFn: () =>
      startBankReconciliation({
        ...form,
        statementBalance: Number(form.statementBalance),
        bookBalance: Number(form.bookBalance),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["banking", "reconciliations"] }),
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [matchForm, setMatchForm] = useState({ bankTransactionId: "", journalEntryLineId: "" });
  const matchMutation = useMutation({
    mutationFn: ({ id, bankTransactionId, journalEntryLineId }: { id: string; bankTransactionId?: string; journalEntryLineId?: string }) =>
      matchBankReconciliationItem(id, { bankTransactionId, journalEntryLineId }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["banking", "reconciliations"] });
      queryClient.invalidateQueries({ queryKey: ["banking", "suggested-matches", variables.id] });
      setMatchForm({ bankTransactionId: "", journalEntryLineId: "" });
    },
  });
  const closeMutation = useMutation({
    mutationFn: closeBankReconciliation,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["banking", "reconciliations"] }),
  });

  return (
    <div className="space-y-6">
      {canManage && (
        <Card title="Iniciar conciliacion">
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-5"
            onSubmit={(e) => {
              e.preventDefault();
              startMutation.mutate();
            }}
          >
            <Select value={form.bankAccountId} onChange={(e) => setForm({ ...form, bankAccountId: e.target.value })} required>
              <option value="">Cuenta bancaria...</option>
              {accounts?.data.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bankName} {a.accountNumber}
                </option>
              ))}
            </Select>
            <Input type="date" label="Inicio periodo" value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} />
            <Input type="date" label="Fin periodo" value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />
            <Input
              type="number"
              placeholder="Saldo extracto"
              value={form.statementBalance}
              onChange={(e) => setForm({ ...form, statementBalance: e.target.value })}
              required
            />
            <Input
              type="number"
              placeholder="Saldo libros"
              value={form.bookBalance}
              onChange={(e) => setForm({ ...form, bookBalance: e.target.value })}
              required
            />
            <Button type="submit" loading={startMutation.isPending}>
              Iniciar
            </Button>
          </form>
        </Card>
      )}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Periodo</Th>
                <Th>Extracto</Th>
                <Th>Libros</Th>
                <Th>Diferencia</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {reconciliations?.data.map((r) => (
                <Fragment key={r.id}>
                  <TableRow>
                    <Td className="font-medium text-slate-900">
                      {r.periodStart.slice(0, 10)} - {r.periodEnd.slice(0, 10)}
                    </Td>
                    <Td>{formatCOP(r.statementBalance)}</Td>
                    <Td>{formatCOP(r.bookBalance)}</Td>
                    <Td>{formatCOP(r.statementBalance - r.bookBalance)}</Td>
                    <Td>
                      <Badge tone={r.status === "COMPLETED" ? "success" : "neutral"}>{RECONCILIATION_STATUS_LABEL[r.status] ?? r.status}</Badge>
                    </Td>
                    <Td className="text-right">
                      <Button size="sm" variant="secondary" onClick={() => setExpandedId(expandedId === r.id ? null : r.id)}>
                        {expandedId === r.id ? "Ocultar" : "Ver"}
                      </Button>
                    </Td>
                  </TableRow>
                  {expandedId === r.id && (
                    <tr>
                      <td colSpan={6} className="bg-slate-50 p-4">
                        <p className="mb-2 text-xs font-semibold text-slate-500">Items conciliados</p>
                        {r.items.map((item) => (
                          <p key={item.id} className="text-xs text-slate-600">
                            BankTransaction: {item.bankTransactionId ?? "-"} / JournalEntryLine: {item.journalEntryLineId ?? "-"}
                          </p>
                        ))}
                        {r.items.length === 0 && <p className="text-xs text-slate-400">Sin items todavia.</p>}

                        {r.status === "IN_PROGRESS" && (
                          <>
                            <SuggestedMatchesList
                              reconciliationId={r.id}
                              onConfirm={(bankTransactionId, journalEntryLineId) =>
                                matchMutation.mutate({ id: r.id, bankTransactionId, journalEntryLineId })
                              }
                              confirming={matchMutation.isPending}
                              canManage={canManage}
                            />

                            {canManage && (
                              <>
                                <p className="mb-1 mt-4 text-xs font-semibold text-slate-500">Emparejar a mano</p>
                                <div className="flex flex-wrap items-end gap-2">
                                  <Input
                                    placeholder="bankTransactionId"
                                    value={matchForm.bankTransactionId}
                                    onChange={(e) => setMatchForm({ ...matchForm, bankTransactionId: e.target.value })}
                                  />
                                  <Input
                                    placeholder="journalEntryLineId"
                                    value={matchForm.journalEntryLineId}
                                    onChange={(e) => setMatchForm({ ...matchForm, journalEntryLineId: e.target.value })}
                                  />
                                  <Button
                                    size="sm"
                                    onClick={() =>
                                      matchMutation.mutate({
                                        id: r.id,
                                        bankTransactionId: matchForm.bankTransactionId || undefined,
                                        journalEntryLineId: matchForm.journalEntryLineId || undefined,
                                      })
                                    }
                                    loading={matchMutation.isPending}
                                  >
                                    Emparejar
                                  </Button>
                                  <Button size="sm" variant="danger" onClick={() => closeMutation.mutate(r.id)} loading={closeMutation.isPending}>
                                    Cerrar conciliacion
                                  </Button>
                                </div>
                              </>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

type BankSection = "accounts" | "transactions" | "transfers" | "reconciliations";

export function BankingPage() {
  const [section, setSection] = useState<BankSection>("accounts");
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const canRead = useAuthStore((s) => s.hasPermission("accounting.read"));
  const canManage = useAuthStore((s) => s.hasPermission("accounting.manage"));

  if (!canRead) {
    return (
      <AppLayout>
        <h1 className="mb-4 text-lg font-semibold text-slate-900">Bancos</h1>
        <Alert tone="warning">Tu usuario no tiene permiso para ver esta seccion.</Alert>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Cajas y bancos</h1>
      <ModuleTabs
        label="Cajas y bancos"
        value={section}
        onChange={setSection}
        tabs={[
          { value: "accounts", label: "Cajas y bancos" },
          { value: "transactions", label: "Movimientos" },
          { value: "transfers", label: "Traslados" },
          { value: "reconciliations", label: "Conciliaciones" },
        ]}
      />

      {section === "accounts" && (
        <BankAccountsSection
          canManage={canManage}
          onOpenAccount={(id) => {
            setSelectedAccountId(id);
            setSection("transactions");
          }}
        />
      )}
      {section === "transactions" && (
        <BankTransactionsSection canManage={canManage} bankAccountId={selectedAccountId} setBankAccountId={setSelectedAccountId} />
      )}
      {section === "transfers" && <TransfersSection canManage={canManage} />}
      {section === "reconciliations" && <ReconciliationsSection canManage={canManage} />}
    </AppLayout>
  );
}
