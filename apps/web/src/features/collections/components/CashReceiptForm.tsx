import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatCOP, round2 } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Alert } from "../../../components/ui/Alert";
import { BankAccountSelect } from "../../../components/ui/BankAccountSelect";
import { PartyCombobox } from "../../../components/ui/PartyCombobox";
import type { CustomerRecord } from "../../customers/api/customer.api";
import { printReceivablePaymentPdf, registerReceivablePayment, type AccountReceivableRecord } from "../api/collections.api";

interface CashReceiptFormProps {
  /** Cuentas por cobrar abiertas (no pagadas ni anuladas). */
  openReceivables: AccountReceivableRecord[];
  customers: CustomerRecord[];
  onClose: () => void;
}

type Method = "CASH" | "TRANSFER" | "CARD";
const METHODS: { value: Method; label: string }[] = [
  { value: "CASH", label: "Efectivo" },
  { value: "TRANSFER", label: "Transferencia" },
  { value: "CARD", label: "Tarjeta" },
];

/** Reparte un valor recibido entre las facturas, de la que vence primero a la ultima (como Siigo). */
export function distributeReceived(received: number, rows: { id: string; balance: number }[]): Record<string, number> {
  let left = round2(received);
  const result: Record<string, number> = {};
  for (const r of rows) {
    const pay = round2(Math.min(r.balance, Math.max(0, left)));
    result[r.id] = pay;
    left = round2(left - pay);
  }
  return result;
}

/**
 * Recibo de caja estilo Siigo: se elige el cliente, aparecen todas sus facturas con saldo y el pago se
 * reparte entre ellas. Cada factura abonada se registra con el abono que ya existia
 * (POST /accounts-receivable/:id/payments), asi que cada una queda con su propio comprobante de recaudo.
 */
export function CashReceiptForm({ openReceivables, customers, onClose }: CashReceiptFormProps) {
  const queryClient = useQueryClient();
  const [customerId, setCustomerId] = useState("");
  const [method, setMethod] = useState<Method>("TRANSFER");
  const [bankAccountId, setBankAccountId] = useState("");
  const [received, setReceived] = useState("");
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ label: string; amount: number; paymentId: string }[] | null>(null);

  // Solo clientes que deben algo, con lo que deben al lado.
  const debtors = useMemo(() => {
    const owed = new Map<string, number>();
    for (const ar of openReceivables) owed.set(ar.customerId, (owed.get(ar.customerId) ?? 0) + ar.balance);
    return customers
      .filter((c) => owed.has(c.id))
      .map((c) => ({ id: c.id, name: c.name, document: `${c.documentNumber} · debe ${formatCOP(owed.get(c.id)!)}` }));
  }, [openReceivables, customers]);

  const rows = useMemo(
    () => openReceivables.filter((ar) => ar.customerId === customerId).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [openReceivables, customerId]
  );
  const amountOf = (id: string) => Number(amounts[id]) || 0;
  const total = round2(rows.reduce((sum, r) => sum + amountOf(r.id), 0));
  const pendingTotal = round2(rows.reduce((sum, r) => sum + r.balance, 0));
  const overpaid = rows.find((r) => amountOf(r.id) > r.balance);
  const receivedNumber = Number(received) || 0;

  function chooseCustomer(id: string) {
    setCustomerId(id);
    setAmounts({});
    setReceived("");
    setDone(null);
  }

  function applyReceived(value: string) {
    setReceived(value);
    const split = distributeReceived(Number(value) || 0, rows);
    setAmounts(Object.fromEntries(Object.entries(split).map(([id, v]) => [id, v > 0 ? String(v) : ""])));
  }

  const blockReason = !customerId
    ? "Elija el cliente."
    : rows.length === 0
      ? "Este cliente no tiene facturas con saldo."
      : total <= 0
        ? "Escriba el valor recibido o el abono de cada factura."
        : overpaid
          ? `El abono a ${overpaid.documentLabel} pasa de su saldo (${formatCOP(overpaid.balance)}).`
          : receivedNumber > pendingTotal
            ? `Recibió más de lo que debe el cliente (${formatCOP(pendingTotal)}): Contapro no maneja saldo a favor en el recibo de caja.`
            : null;

  const saveMutation = useMutation({
    mutationFn: async () => {
      const registered: { label: string; amount: number; paymentId: string }[] = [];
      for (const r of rows) {
        const amount = amountOf(r.id);
        if (amount <= 0) continue;
        try {
          const result = await registerReceivablePayment(r.id, { amount, method, bankAccountId: method === "CASH" ? undefined : bankAccountId || undefined });
          registered.push({ label: r.documentLabel, amount, paymentId: result.payment.id });
        } catch (err) {
          // Lo que ya se abono queda abonado: se informa hasta donde llego.
          const done = registered.map((x) => `${x.label} (${formatCOP(x.amount)})`).join(", ");
          throw new Error(`${(err as Error).message}${done ? ` — Sí quedaron abonadas: ${done}.` : ""}`);
        } finally {
          void queryClient.invalidateQueries({ queryKey: ["accounts-receivable"] });
        }
      }
      return registered;
    },
    onSuccess: (registered) => {
      setDone(registered);
      setAmounts({});
      setReceived("");
      void queryClient.invalidateQueries({ queryKey: ["customers"] });
    },
  });
  const printMutation = useMutation({ mutationFn: printReceivablePaymentPdf });

  return (
    <>
      <Card className="mb-4">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-light text-brand-600">Recibo de caja</h2>
            <p className="mt-1 text-xs text-slate-500">Pago o abono de un cliente a una o varias facturas.</p>
          </div>
          <div className="text-right text-sm">
            <span className="block text-xs text-slate-500">Fecha de elaboración</span>
            <span className="font-medium text-slate-800">{new Date().toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric" })}</span>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-700">Cliente</span>
            <PartyCombobox ariaLabel="Cliente" parties={debtors} value={customerId} onChange={chooseCustomer} />
            {debtors.length === 0 && <p className="mt-1 text-xs text-slate-500">Ningún cliente tiene facturas con saldo.</p>}
          </div>
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-700">Forma de pago</span>
            <div className="flex flex-wrap items-center gap-5 py-2 text-sm text-slate-700">
              {METHODS.map((m) => (
                <label key={m.value} className="inline-flex items-center gap-2">
                  <input type="radio" name="receipt-method" className="h-4 w-4" checked={method === m.value} onChange={() => setMethod(m.value)} />
                  {m.label}
                </label>
              ))}
            </div>
            {method !== "CASH" && <BankAccountSelect method={method} value={bankAccountId} onChange={setBankAccountId} />}
          </div>
        </div>

        {customerId && (
          <>
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm text-slate-600">Facturas del cliente con saldo pendiente. Marque las que paga o escriba el abono.</p>
              <div className="w-56">
                <Input
                  type="number"
                  min={0}
                  step="any"
                  label="Valor recibido"
                  title="Se reparte solo, empezando por la factura que vence primero"
                  className="text-right"
                  value={received}
                  onChange={(e) => applyReceived(e.target.value)}
                />
              </div>
            </div>
            <div className="overflow-x-auto rounded-md border border-slate-200">
              <table className="w-full min-w-[620px] text-sm">
                <thead className="bg-slate-100 text-left text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="w-10 px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label="Pagar todas"
                        className="h-4 w-4"
                        checked={rows.length > 0 && rows.every((r) => amountOf(r.id) === r.balance)}
                        onChange={(e) => {
                          setReceived("");
                          setAmounts(e.target.checked ? Object.fromEntries(rows.map((r) => [r.id, String(r.balance)])) : {});
                        }}
                      />
                    </th>
                    <th className="px-3 py-2">Documento</th>
                    <th className="px-3 py-2">Vencimiento</th>
                    <th className="px-3 py-2 text-right">Saldo</th>
                    <th className="w-44 px-3 py-2 text-right">Pago o abono</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-400">
                        El cliente no tiene documentos con saldo pendiente.
                      </td>
                    </tr>
                  )}
                  {rows.map((r) => {
                    const overdue = r.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
                    return (
                      <tr key={r.id}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            aria-label={`Pagar ${r.documentLabel} completa`}
                            className="h-4 w-4"
                            checked={amountOf(r.id) === r.balance}
                            onChange={(e) => {
                              setReceived("");
                              setAmounts((prev) => ({ ...prev, [r.id]: e.target.checked ? String(r.balance) : "" }));
                            }}
                          />
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-800">{r.documentLabel}</td>
                        <td className={`px-3 py-2 ${overdue ? "text-danger-600" : "text-slate-600"}`}>
                          {r.dueDate.slice(0, 10)}
                          {overdue && " (vencida)"}
                        </td>
                        <td className="px-3 py-2 text-right">{formatCOP(r.balance)}</td>
                        <td className="px-3 py-2">
                          <Input
                            type="number"
                            min={0}
                            max={r.balance}
                            step="any"
                            aria-label={`Abono a ${r.documentLabel}`}
                            className="text-right"
                            value={amounts[r.id] ?? ""}
                            onChange={(e) => {
                              setReceived("");
                              setAmounts((prev) => ({ ...prev, [r.id]: e.target.value }));
                            }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end">
              <div className="w-full max-w-sm rounded-lg bg-slate-50 p-4 text-sm">
                <div className="flex justify-between py-1 text-slate-600">
                  <span>Saldo del cliente</span>
                  <span>{formatCOP(pendingTotal)}</span>
                </div>
                <div className="flex justify-between py-1 text-slate-600">
                  <span>Queda debiendo</span>
                  <span>{formatCOP(Math.max(0, round2(pendingTotal - total)))}</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-3">
                  <span className="text-base font-semibold text-slate-900">Total recibido</span>
                  <span className="text-2xl font-semibold text-slate-900">{formatCOP(total)}</span>
                </div>
                <p className="mt-3 text-xs text-slate-500">Cada factura abonada queda con su propio comprobante de recaudo y su recibo imprimible.</p>
              </div>
            </div>
          </>
        )}

        {saveMutation.isError && (
          <Alert tone="danger" className="mt-4">
            {(saveMutation.error as Error).message}
          </Alert>
        )}
        {done && (
          <Alert tone="success" className="mt-4">
            <p>Recibo registrado por {formatCOP(done.reduce((s, d) => s + d.amount, 0))}.</p>
            <ul className="mt-2 space-y-1">
              {done.map((d) => (
                <li key={d.paymentId} className="flex items-center gap-3">
                  <span>
                    {d.label}: {formatCOP(d.amount)}
                  </span>
                  <button type="button" className="text-xs font-medium underline" onClick={() => printMutation.mutate(d.paymentId)}>
                    Imprimir recibo
                  </button>
                </li>
              ))}
            </ul>
          </Alert>
        )}
      </Card>
      <div className="sticky bottom-0 z-10 -mx-4 mb-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center justify-end gap-2 pr-16">
          <span className="mr-auto text-xs text-warning-600">{done ? "" : blockReason}</span>
          <Button type="button" variant="ghost" onClick={onClose}>
            {done ? "Cerrar" : "Cancelar"}
          </Button>
          <Button type="button" disabled={blockReason !== null} loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
            Guardar recibo
          </Button>
        </div>
      </div>
    </>
  );
}
