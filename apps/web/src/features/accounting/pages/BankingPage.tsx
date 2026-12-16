import { Fragment, useRef, useState, type ChangeEvent } from "react";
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
import { listAccounts } from "../api/accounting.api";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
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

function BankAccountsSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  const { data: chart } = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts, retry: false });
  const emptyForm = { bankName: "", accountNumber: "", accountType: "AHORROS", ledgerAccountId: "" };
  const [form, setForm] = useState(emptyForm);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkLedgerId, setLinkLedgerId] = useState("");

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

  return (
    <div className="space-y-6">
      {canManage && (
        <Card title="Nueva cuenta bancaria">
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

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : data?.data.length === 0 ? (
          <EmptyState title="No hay cuentas bancarias registradas" />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Banco</Th>
                <Th>Numero</Th>
                <Th>Tipo</Th>
                <Th>Subcuenta contable</Th>
                <Th>Saldo</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {data?.data.map((a) => (
                <TableRow key={a.id}>
                  <Td className="font-medium text-slate-900">
                    {a.bankName} {a.isPrimary && <Badge tone="success">Principal</Badge>}
                  </Td>
                  <Td>{a.accountNumber}</Td>
                  <Td>{a.accountType}</Td>
                  <Td>
                    {a.ledgerAccountCode ? (
                      <span>
                        <span className="font-mono text-slate-500">{a.ledgerAccountCode}</span> {a.ledgerAccountName}
                      </span>
                    ) : linkingId === a.id ? (
                      <span className="inline-flex items-center gap-2">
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
                      <span className="text-amber-700">Sin subcuenta: sus movimientos quedan en 1110 Bancos</span>
                    )}
                  </Td>
                  <Td>{formatCOP(a.currentBalance)}</Td>
                  <Td className="text-right">
                    {canManage && !a.ledgerAccountId && linkingId !== a.id && (
                      <Button size="sm" onClick={() => setLinkingId(a.id)}>
                        Amarrar a subcuenta
                      </Button>
                    )}
                    {canManage && a.ledgerAccountId && !a.isPrimary && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={primaryMutation.isPending && primaryMutation.variables === a.id}
                        onClick={() => primaryMutation.mutate(a.id)}
                        title="Ahi caen los movimientos automaticos que no eligen banco (ventas con tarjeta, pago del 350...)"
                      >
                        Hacer principal
                      </Button>
                    )}
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <p className="text-xs text-slate-500">
        El banco <b>principal</b> recibe lo que Contapro contabiliza solo sin elegir banco (ventas con tarjeta, pago de retenciones,
        comisiones). En cobros, pagos a proveedores y gastos usted elige el banco cuando el pago no es en efectivo.
      </p>
    </div>
  );
}

function BankTransactionsSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const { data: accounts } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  const [bankAccountId, setBankAccountId] = useState("");
  const { data: transactions } = useQuery({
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

  return (
    <div className="space-y-6">
      <Card title="Movimientos bancarios">
        <Select className="mb-4" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
          <option value="">Seleccionar cuenta bancaria...</option>
          {accounts?.data.map((a) => (
            <option key={a.id} value={a.id}>
              {a.bankName} {a.accountNumber}
            </option>
          ))}
        </Select>

        {bankAccountId && canManage && (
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
              <option value="CREDIT">Credito (entrada)</option>
              <option value="DEBIT">Debito (salida)</option>
            </Select>
            <Button type="submit" loading={createMutation.isPending}>
              Registrar
            </Button>
          </form>
        )}
      </Card>

      {bankAccountId && canManage && (
        <Card title="Leer extracto bancario automaticamente">
          <p className="mb-3 text-sm text-slate-500">
            Sube una foto o el PDF del extracto de la cuenta seleccionada y se listan abajo los movimientos encontrados. Revisa, desmarca
            los que no correspondan y confirma para registrarlos.
          </p>
          <input
            ref={statementFileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            className="hidden"
            onChange={handleStatementFileSelected}
          />
          <Button type="button" loading={extractMutation.isPending} onClick={() => statementFileInputRef.current?.click()}>
            Leer extracto (foto/PDF)
          </Button>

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
                          <Td>{t.type}</Td>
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
          {transactions?.data.length === 0 ? (
            <EmptyState title="Sin movimientos" />
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Descripcion</Th>
                  <Th>Tipo</Th>
                  <Th>Monto</Th>
                  <Th>Conciliado</Th>
                  <Th>Id</Th>
                </tr>
              </TableHead>
              <TableBody>
                {transactions?.data.map((t) => (
                  <TableRow key={t.id}>
                    <Td>{t.date.slice(0, 10)}</Td>
                    <Td>{t.description}</Td>
                    <Td>{t.type}</Td>
                    <Td>{formatCOP(t.amount)}</Td>
                    <Td>
                      <Badge tone={t.reconciled ? "success" : "neutral"}>{t.reconciled ? "Si" : "No"}</Badge>
                    </Td>
                    <Td className="font-mono text-xs text-slate-400">{t.id}</Td>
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

type BankSection = "accounts" | "transactions" | "reconciliations";

export function BankingPage() {
  const [section, setSection] = useState<BankSection>("accounts");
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
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Bancos</h1>
      <div className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        <Button size="sm" variant={section === "accounts" ? "primary" : "secondary"} onClick={() => setSection("accounts")}>
          Cuentas bancarias
        </Button>
        <Button size="sm" variant={section === "transactions" ? "primary" : "secondary"} onClick={() => setSection("transactions")}>
          Movimientos
        </Button>
        <Button size="sm" variant={section === "reconciliations" ? "primary" : "secondary"} onClick={() => setSection("reconciliations")}>
          Conciliaciones
        </Button>
      </div>

      {section === "accounts" && <BankAccountsSection canManage={canManage} />}
      {section === "transactions" && <BankTransactionsSection canManage={canManage} />}
      {section === "reconciliations" && <ReconciliationsSection canManage={canManage} />}
    </AppLayout>
  );
}
