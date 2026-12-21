import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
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
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { Download, Plus } from "lucide-react";
import { CashReceiptForm } from "../components/CashReceiptForm";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { ThirdPartyStatementDrawer, type StatementParty } from "../../accounting/components/ThirdPartyStatementDrawer";
import { listCustomers } from "../../customers/api/customer.api";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { LedgerReceivablesCard } from "../components/LedgerReceivablesCard";
import { PaymentHistoryCard } from "../../../components/ui/PaymentHistoryCard";
import {
  createReceivableCheckout,
  listAccountsReceivable,
  printReceivablePaymentPdf,
  listReceivablePayments,
  registerReceivablePayment,
  type AccountReceivableRecord,
} from "../api/collections.api";
import { AdjustReceivableInline } from "../components/AdjustReceivableInline";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Dias de mora a hoy (0 = al dia). */
function daysOverdue(dueDate: string, today: string): number {
  const diff = (Date.parse(today) - Date.parse(dueDate.slice(0, 10))) / 86_400_000;
  return Math.max(0, Math.round(diff));
}

const AGING = [
  { key: "current", label: "Al día", test: (d: number) => d === 0 },
  { key: "1-30", label: "1 a 30 días", test: (d: number) => d >= 1 && d <= 30 },
  { key: "31-60", label: "31 a 60 días", test: (d: number) => d >= 31 && d <= 60 },
  { key: "61-90", label: "61 a 90 días", test: (d: number) => d >= 61 && d <= 90 },
  { key: "90+", label: "Más de 90 días", test: (d: number) => d > 90 },
] as const;
type AgingKey = (typeof AGING)[number]["key"];

function statusTone(status: string): "success" | "danger" | "warning" | "neutral" {
  if (status === "PAID") return "success";
  if (status === "CANCELLED") return "neutral";
  if (status === "OVERDUE") return "danger";
  return "warning";
}

const RECEIVABLE_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pendiente",
  PARTIAL: "Abono parcial",
  PAID: "Pagada",
  OVERDUE: "Vencida",
  CANCELLED: "Anulada",
};

export function CollectionsPage() {
  const canManageAdjust = useAuthStore((s) => s.hasPermission("collection.manage"));
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["accounts-receivable"], queryFn: () => listAccountsReceivable() });
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: () => listCustomers() });
  const [payingId, setPayingId] = useState<string | null>(null);
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [payForm, setPayForm] = useState({ amount: "", method: "CASH", bankAccountId: "" });
  // Recibo de caja (varias facturas de un cliente a la vez, como Siigo); «+ Crear → Recibo de caja» llega con ?new=1.
  const [searchParams, setSearchParams] = useSearchParams();
  const [showReceipt, setShowReceipt] = useState(searchParams.get("new") === "1");
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowReceipt(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [checkoutResult, setCheckoutResult] = useState<{ id: string; url: string } | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  function invalidate() {
    return queryClient.invalidateQueries({ queryKey: ["accounts-receivable"] });
  }

  // Recibo imprimible solo del ultimo pago recien registrado por cada cuenta -- no hay historial
  // de pagos en esta pantalla, mismo criterio que el recibo de abono a proveedor.
  const [lastPaymentByReceivable, setLastPaymentByReceivable] = useState<Record<string, string>>({});

  const payMutation = useMutation({
    mutationFn: (id: string) => registerReceivablePayment(id, { amount: Number(payForm.amount), method: payForm.method, bankAccountId: payForm.method === "CASH" ? undefined : payForm.bankAccountId || undefined }),
    onSuccess: (result, accountReceivableId) => {
      invalidate();
      setPayingId(null);
      setPayForm({ amount: "", method: "CASH", bankAccountId: "" });
      setLastPaymentByReceivable((prev) => ({ ...prev, [accountReceivableId]: result.payment.id }));
    },
  });
  const printMutation = useMutation({ mutationFn: printReceivablePaymentPdf });

  const checkoutMutation = useMutation({
    mutationFn: (id: string) => createReceivableCheckout(id),
    onSuccess: (result, id) => {
      setCheckoutResult({ id, url: result.checkoutUrl });
      setCheckoutError(null);
    },
    onError: (err: Error) => setCheckoutError(err.message),
  });

  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Por defecto solo lo que falta por cobrar; pagadas y anuladas a un clic (quitando la etiqueta).
  const [statusFilter, setStatusFilter] = useState<"open" | "overdue" | "PAID" | "all">("open");
  const [agingFilter, setAgingFilter] = useState<AgingKey | null>(null);
  const [statementFor, setStatementFor] = useState<StatementParty | null>(null);
  const canReadAccounting = useAuthStore((s) => s.hasPermission("accounting.read"));

  const customerOf = (id: string) => customers?.data.find((c) => c.id === id);
  function customerName(id: string): string {
    return customerOf(id)?.name ?? id;
  }

  const today = todayStr();
  const isOpen = (ar: AccountReceivableRecord) => ar.status !== "PAID" && ar.status !== "CANCELLED";
  const overdueDays = (ar: AccountReceivableRecord) => (isOpen(ar) ? daysOverdue(ar.dueDate, today) : 0);
  const all = data?.data ?? [];
  const open = all.filter(isOpen);
  const totalOwed = open.reduce((sum, ar) => sum + ar.balance, 0);
  const overdueTotal = open.filter((ar) => overdueDays(ar) > 0).reduce((sum, ar) => sum + ar.balance, 0);
  const agingTotals = AGING.map((a) => ({ ...a, total: open.filter((ar) => a.test(overdueDays(ar))).reduce((sum, ar) => sum + ar.balance, 0) }));

  const term = search.trim().toLowerCase();
  const filtered = all.filter((ar) => {
    if (term) {
      const c = customerOf(ar.customerId);
      if (!`${c?.name ?? ""} ${c?.documentNumber ?? ""} ${ar.documentLabel}`.toLowerCase().includes(term)) return false;
    }
    if (statusFilter === "open" && !isOpen(ar)) return false;
    if (statusFilter === "overdue" && !(isOpen(ar) && overdueDays(ar) > 0)) return false;
    if (statusFilter === "PAID" && ar.status !== "PAID") return false;
    if (agingFilter && !(isOpen(ar) && AGING.find((a) => a.key === agingFilter)!.test(overdueDays(ar)))) return false;
    return true;
  });
  const STATUS_FILTER_LABEL = { open: "Por cobrar", overdue: "Vencidas", PAID: "Pagadas", all: "" };
  const activeFilters: ActiveFilter[] = [];
  if (statusFilter !== "all") activeFilters.push({ label: `Estado: ${STATUS_FILTER_LABEL[statusFilter]}`, onRemove: () => setStatusFilter("all") });
  if (agingFilter) activeFilters.push({ label: `Mora: ${AGING.find((a) => a.key === agingFilter)!.label}`, onRemove: () => setAgingFilter(null) });

  function exportReceivables() {
    const rows: unknown[][] = [
      ["Cliente", "Documento", "Factura / venta", "Valor original", "Saldo", "Vencimiento", "Días de mora", "Estado"],
      ...filtered.map((ar) => {
        const c = customerOf(ar.customerId);
        return [
          c?.name ?? "",
          c ? `${c.documentType} ${c.documentNumber}` : "",
          ar.saleId ? `Venta ${ar.documentLabel}` : ar.documentLabel,
          ar.amount,
          ar.balance,
          ar.dueDate.slice(0, 10),
          overdueDays(ar),
          RECEIVABLE_STATUS_LABEL[ar.status] ?? ar.status,
        ];
      }),
    ];
    return downloadWorkbook("cuentas-por-cobrar.xlsx", "Cuentas por cobrar", rows, [36, 16, 16, 15, 15, 12, 11, 13]);
  }

  return (
    <AppLayout>
      <PageHeader
        title="Cuentas por cobrar"
        subtitle={
          <>
            Le deben {formatCOP(totalOwed)}
            {overdueTotal > 0 && <span className="font-medium text-danger-700"> · {formatCOP(overdueTotal)} vencido</span>}
            <span className="block text-xs text-slate-500">
              Ventas a crédito y facturas con cliente. Se cobran con un abono o con un link de pago en línea (Wompi).
            </span>
          </>
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportReceivables()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            {canManageAdjust && !showReceipt && (
              <Button onClick={() => setShowReceipt(true)}>
                <Plus size={16} aria-hidden="true" />
                Recibo de caja
              </Button>
            )}
          </>
        }
      />

      {showReceipt && canManageAdjust && <CashReceiptForm openReceivables={open} customers={customers?.data ?? []} onClose={() => setShowReceipt(false)} />}

      {open.length > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="Cartera por edades">
          {agingTotals.map((a) => {
            const active = agingFilter === a.key;
            const late = a.key !== "current";
            return (
              <button
                key={a.key}
                type="button"
                aria-pressed={active}
                onClick={() => setAgingFilter(active ? null : a.key)}
                className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                  active ? "border-brand-400 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <span className="block text-xs font-medium text-slate-600">{a.label}</span>
                <span className={`block text-base font-semibold tabular-nums ${late && a.total > 0 ? "text-danger-700" : "text-slate-900"}`}>
                  {formatCOP(a.total)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {checkoutResult && (
        <Alert tone="info" className="mb-4">
          Link de pago generado:{" "}
          <a href={checkoutResult.url} target="_blank" rel="noreferrer" className="underline">
            {checkoutResult.url}
          </a>
          <button className="ml-2 text-xs underline" onClick={() => setCheckoutResult(null)}>
            Cerrar
          </button>
        </Alert>
      )}
      {checkoutError && (
        <Alert tone="danger" className="mb-4">
          {checkoutError}
        </Alert>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por cliente, NIT o factura…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <Select label="Estado" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="open">Por cobrar</option>
              <option value="overdue">Vencidas</option>
              <option value="PAID">Pagadas</option>
              <option value="all">Todas</option>
            </Select>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {all.length === 0 ? "No hay cuentas por cobrar todavía." : "Ninguna cuenta por cobrar coincide con el filtro."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Cliente</Th>
                <Th>Factura</Th>
                <Th className="text-right">Valor original</Th>
                <Th className="text-right">Saldo</Th>
                <Th>Vencimiento</Th>
                <Th>Estado</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {filtered.map((ar) => {
                const lastPaymentId = lastPaymentByReceivable[ar.id];
                const c = customerOf(ar.customerId);
                const days = overdueDays(ar);
                return (
                <TableRow key={ar.id}>
                  <Td>
                    <div className="font-medium text-slate-900">{customerName(ar.customerId)}</div>
                    {c && (
                      <div className="text-xs text-slate-600">
                        {c.documentType} {c.documentNumber}
                      </div>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">{ar.saleId ? `Venta ${ar.documentLabel}` : ar.documentLabel}</Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(ar.amount)}</Td>
                  <Td className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">{formatCOP(ar.balance)}</Td>
                  <Td className="whitespace-nowrap">
                    <span className={`tabular-nums ${days > 0 ? "font-medium text-danger-700" : ""}`}>{ar.dueDate.slice(0, 10)}</span>
                    {days > 0 && <div className="text-xs text-danger-700">{days} días de mora</div>}
                  </Td>
                  <Td>
                    {days > 0 ? (
                      <Badge tone="danger">Vencida</Badge>
                    ) : (
                      <Badge tone={statusTone(ar.status)}>{RECEIVABLE_STATUS_LABEL[ar.status] ?? ar.status}</Badge>
                    )}
                  </Td>
                  <Td className="text-right">
                    {c && payingId !== ar.id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="mb-1 mr-1 whitespace-nowrap !bg-brand-50 !text-brand-700 hover:!bg-brand-100"
                        onClick={() => setStatementFor({ name: c.name, documentType: c.documentType, document: c.documentNumber })}
                      >
                        Estado de cuenta
                      </Button>
                    )}
                    {adjustingId === ar.id && (
                      <AdjustReceivableInline
                        receivableId={ar.id}
                        balance={ar.balance}
                        label={c?.name ?? "el cliente"}
                        onCancel={() => setAdjustingId(null)}
                        onDone={() => {
                          setAdjustingId(null);
                          void invalidate();
                          void queryClient.invalidateQueries({ queryKey: ["accounting"] });
                        }}
                      />
                    )}
                    {ar.status !== "PAID" && ar.status !== "CANCELLED" && payingId !== ar.id && adjustingId !== ar.id && (
                      <span className="inline-flex items-center gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setPayingId(ar.id)}>
                          Abonar
                        </Button>
                        {canManageAdjust && (
                          <Button size="sm" variant="secondary" onClick={() => setAdjustingId(ar.id)}>
                            Ajustar
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={checkoutMutation.isPending}
                          onClick={() => checkoutMutation.mutate(ar.id)}
                        >
                          Generar link de pago
                        </Button>
                      </span>
                    )}
                    {payingId === ar.id && (
                      <span className="inline-flex items-center gap-2">
                        <Input
                          type="number"
                          className="w-24"
                          placeholder="Monto"
                          value={payForm.amount}
                          onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                        />
                        <Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                          <option value="CASH">Efectivo</option>
                          <option value="CARD">Tarjeta</option>
                          <option value="TRANSFER">Transferencia</option>
                        </Select>
                        <BankAccountSelect method={payForm.method} value={payForm.bankAccountId} onChange={(bankAccountId) => setPayForm({ ...payForm, bankAccountId })} />
                        <Button size="sm" disabled={!payForm.amount} loading={payMutation.isPending} onClick={() => payMutation.mutate(ar.id)}>
                          Confirmar
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => setPayingId(null)}>
                          Cancelar
                        </Button>
                      </span>
                    )}
                    {lastPaymentId && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="ml-2"
                        onClick={() => printMutation.mutate(lastPaymentId)}
                        loading={printMutation.isPending && printMutation.variables === lastPaymentId}
                      >
                        Imprimir recibo
                      </Button>
                    )}
                  </Td>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {!isLoading && all.length > 0 && <ListFooter shown={filtered.length} total={all.length} noun="cuentas por cobrar" />}
      </Card>
      {canReadAccounting && !isLoading && (
        <LedgerReceivablesCard
          openReceivables={open.map((ar) => ({ document: (customerOf(ar.customerId)?.documentNumber ?? "").replace(/\D/g, ""), balance: ar.balance }))}
          onStatement={setStatementFor}
        />
      )}
      <ThirdPartyStatementDrawer party={statementFor} onClose={() => setStatementFor(null)} />

      <PaymentHistoryCard
        title="Historial de recibos de caja"
        queryKey="receivable-payments"
        partyLabel="Cliente"
        fetchPayments={listReceivablePayments}
        printPayment={printReceivablePaymentPdf}
      />
    </AppLayout>
  );
}
