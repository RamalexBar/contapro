import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { listAccounts } from "../api/accounting.api";
import { listBankAccounts, listTransfers, registerTransfer, type TransferSide } from "../api/banking.api";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

/** Opcion del selector: "cash:<id de la subcuenta 1105xx>" o "bank:<id del banco>". */
function toSide(value: string): TransferSide {
  const [kind, id] = value.split(":");
  return kind === "bank" ? { kind: "BANK", bankAccountId: id! } : { kind: "CASH", ledgerAccountId: id || undefined };
}

/**
 * Traslados de fondos (como en Siigo): consignar el efectivo de la caja al banco, retirar del banco
 * a la caja o pasar plata entre dos bancos. Cada traslado es un comprobante contable y, en cada
 * banco involucrado, un movimiento para la conciliacion.
 */
export function TransfersSection({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const [confirmDialog, confirm] = useConfirm();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const banks = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts });
  const accounts = useQuery({ queryKey: ["accounting", "accounts"], queryFn: listAccounts });
  const transfers = useQuery({ queryKey: ["transfers"], queryFn: listTransfers });

  const options = useMemo(() => {
    const cash = (accounts.data?.data ?? []).filter((a) => a.code.startsWith("1105") && a.code.length > 4 && a.isActive && a.acceptsEntries);
    return [
      ...(cash.length ? cash.map((a) => ({ value: `cash:${a.id}`, label: `Caja · ${a.code} ${a.name}` })) : [{ value: "cash:", label: "Caja general" }]),
      ...(banks.data?.data ?? []).map((b) => ({ value: `bank:${b.id}`, label: `Banco · ${b.bankName} ${b.accountNumber}` })),
    ];
  }, [accounts.data, banks.data]);
  const labelOf = (v: string) => options.find((o) => o.value === v)?.label ?? "";

  const mutation = useMutation({
    mutationFn: registerTransfer,
    onSuccess: () => {
      setMessage({ tone: "success", text: "Traslado registrado y contabilizado." });
      setAmount("");
      setDescription("");
      void queryClient.invalidateQueries({ queryKey: ["transfers"] });
      void queryClient.invalidateQueries({ queryKey: ["banking"] });
    },
    onError: (err: Error) => setMessage({ tone: "danger", text: err.message }),
  });

  async function submit() {
    setMessage(null);
    const value = Number(amount);
    if (!from || !to) return setMessage({ tone: "danger", text: "Elija de dónde sale y a dónde entra la plata." });
    if (from === to) return setMessage({ tone: "danger", text: "El origen y el destino deben ser distintos." });
    if (!(value > 0)) return setMessage({ tone: "danger", text: "Digite un valor mayor a cero." });
    const ok = await confirm({
      title: "¿Registrar el traslado?",
      message: `${formatCOP(value)} de ${labelOf(from)} a ${labelOf(to)}, con fecha ${date}. Se crea el comprobante contable.`,
      confirmLabel: "Registrar traslado",
    });
    if (!ok) return;
    mutation.mutate({ from: toSide(from), to: toSide(to), amount: value, date, description: description.trim() || undefined });
  }

  return (
    <div className="space-y-4">
      {confirmDialog}
      {canManage && (
        <Card>
          <h2 className="mb-3 text-base font-semibold text-slate-900">Nuevo traslado</h2>
          <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr]">
            <Select label="Sale de" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="">Seleccione…</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <ArrowRight size={18} className="hidden self-end mb-2.5 text-slate-400 md:block" aria-hidden="true" />
            <Select label="Entra a" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Seleccione…</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <Input label="Valor" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input label="Fecha" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <Input label="Descripción (opcional)" value={description} maxLength={250} onChange={(e) => setDescription(e.target.value)} placeholder="Ej. Consignación ventas del día" />
          </div>
          {message && (
            <div className="mt-3">
              <Alert tone={message.tone}>{message.text}</Alert>
            </div>
          )}
          <div className="mt-3 flex justify-end">
            <Button onClick={() => void submit()} disabled={mutation.isPending}>
              {mutation.isPending ? "Registrando…" : "Registrar traslado"}
            </Button>
          </div>
        </Card>
      )}

      <Card noPadding>
        <div className="border-b border-slate-200 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Traslados registrados</h2>
        </div>
        {transfers.isLoading ? (
          <Spinner />
        ) : transfers.error ? (
          <Alert tone="danger">{(transfers.error as Error).message}</Alert>
        ) : !transfers.data?.length ? (
          <EmptyState title="Sin traslados" description="Aquí aparecen las consignaciones de caja al banco, los retiros y los traslados entre bancos." />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Comprobante</Th>
                <Th>Fecha</Th>
                <Th>Sale de</Th>
                <Th>Entra a</Th>
                <Th>Descripción</Th>
                <Th className="text-right">Valor</Th>
              </tr>
            </TableHead>
            <TableBody>
              {transfers.data.map((t) => (
                <TableRow key={t.id}>
                  <Td>#{t.number}{t.status === "VOID" ? " (anulado)" : ""}</Td>
                  <Td className="whitespace-nowrap">{new Date(t.date).toLocaleDateString("es-CO", { timeZone: "America/Bogota" })}</Td>
                  <Td>{t.fromAccount}</Td>
                  <Td>{t.toAccount}</Td>
                  <Td>{t.description}</Td>
                  <Td className="text-right tabular-nums">{formatCOP(t.amount)}</Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
