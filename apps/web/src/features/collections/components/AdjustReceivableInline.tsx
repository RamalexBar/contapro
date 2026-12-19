import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { adjustReceivable, type ReceivableAdjustmentReason } from "../api/collections.api";

const REASONS: Record<ReceivableAdjustmentReason, { label: string; account: string }> = {
  ROUNDING: { label: "Diferencia menor / ajuste al peso", account: "539595 Gastos diversos" },
  DISCOUNT: { label: "Descuento por pronto pago", account: "530535 Descuentos comerciales condicionados" },
  WRITE_OFF: { label: "Castigo de cartera (incobrable)", account: "519910 Provisiones - deudores" },
};

/**
 * Ajuste de cartera en la fila de una cuenta por cobrar (como en Siigo): rebaja el saldo sin que
 * entre plata y lo contabiliza contra la cuenta de gasto del motivo.
 */
export function AdjustReceivableInline(props: { receivableId: string; balance: number; label: string; onDone: () => void; onCancel: () => void }) {
  const [confirmDialog, confirm] = useConfirm();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<ReceivableAdjustmentReason>("ROUNDING");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => adjustReceivable(props.receivableId, { amount: Number(amount), reason, note: note.trim() || undefined }),
    onSuccess: props.onDone,
    onError: (err: Error) => setError(err.message),
  });

  async function submit() {
    setError(null);
    const value = Number(amount);
    if (!(value > 0)) return setError("Digite un valor mayor a cero");
    if (value > props.balance) return setError(`No puede superar el saldo (${formatCOP(props.balance)})`);
    const ok = await confirm({
      title: "¿Registrar el ajuste de cartera?",
      message: `Se rebajan ${formatCOP(value)} del saldo de ${props.label} sin recibo de caja, contra la cuenta ${REASONS[reason].account}.`,
      confirmLabel: "Registrar ajuste",
      tone: reason === "WRITE_OFF" ? "danger" : undefined,
    });
    if (ok) mutation.mutate();
  }

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      <span className="text-left">{confirmDialog}</span>
      <Input type="number" className="w-24" placeholder="Valor" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Valor del ajuste" />
      <Select value={reason} onChange={(e) => setReason(e.target.value as ReceivableAdjustmentReason)} aria-label="Motivo del ajuste">
        {(Object.keys(REASONS) as ReceivableAdjustmentReason[]).map((r) => (
          <option key={r} value={r}>
            {REASONS[r].label}
          </option>
        ))}
      </Select>
      <Input className="w-36" placeholder="Nota (opcional)" maxLength={120} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Nota del ajuste" />
      <Button size="sm" loading={mutation.isPending} onClick={() => void submit()}>
        Ajustar
      </Button>
      <Button size="sm" variant="secondary" onClick={props.onCancel}>
        Cancelar
      </Button>
      {error && <span className="w-full text-right text-xs text-danger-700">{error}</span>}
    </span>
  );
}
