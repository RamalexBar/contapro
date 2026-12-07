import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Alert } from "../../../components/ui/Alert";
import { AccountCombobox } from "./AccountCombobox";
import { correctEntry, type AccountRecord, type CostCenterRecord, type JournalEntryRecord } from "../api/accounting.api";

interface EditableLine {
  accountId: string;
  debit: string;
  credit: string;
  description: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Corregir asiento": abre el comprobante ya lleno para que el contador cambie cuentas, valores o
 * descripciones. Al guardar, el API anula el original y deja uno nuevo contabilizado. En asientos
 * automaticos (venta, compra, nomina...) la fecha y el valor total quedan fijos.
 */
export function CorrectEntryCard({
  entry,
  accounts,
  costCenters,
  onDone,
  onCancel,
}: {
  entry: JournalEntryRecord;
  accounts: AccountRecord[];
  costCenters: CostCenterRecord[];
  onDone: (corrected: JournalEntryRecord) => void;
  onCancel: () => void;
}) {
  const isManual = entry.type === "MANUAL";
  const originalTotal = round2(entry.lines.reduce((sum, l) => sum + l.debit, 0));
  const [date, setDate] = useState(entry.date.slice(0, 10));
  const [description, setDescription] = useState(entry.description);
  const [costCenterId, setCostCenterId] = useState(entry.costCenterId ?? "");
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState<EditableLine[]>(
    entry.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.debit ? String(l.debit) : "",
      credit: l.credit ? String(l.credit) : "",
      description: l.description ?? "",
    }))
  );

  const filled = lines.filter((l) => l.accountId);
  const debits = round2(filled.reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const credits = round2(filled.reduce((s, l) => s + (Number(l.credit) || 0), 0));
  const blockReason =
    debits !== credits
      ? `No cuadra: débitos ${formatCOP(debits)} vs. créditos ${formatCOP(credits)}`
      : !isManual && debits !== originalTotal
        ? `En un asiento automático el total debe seguir siendo ${formatCOP(originalTotal)}. Si el valor está mal, corrija el documento (por ejemplo con una nota crédito).`
        : reason.trim().length < 3
          ? "Escriba el motivo de la corrección"
          : null;

  const mutation = useMutation({
    mutationFn: () =>
      correctEntry(entry.id, {
        date: isManual ? date : undefined,
        description,
        costCenterId: costCenterId || undefined,
        reason,
        lines: filled.map((l) => ({
          accountId: l.accountId,
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
          description: l.description || undefined,
        })),
      }),
    onSuccess: onDone,
  });

  function updateLine(index: number, field: keyof EditableLine, value: string) {
    setLines(lines.map((l, i) => (i === index ? { ...l, [field]: value } : l)));
  }

  return (
    <Card title={`Corregir comprobante #${entry.number}`}>
      <p className="mb-3 text-sm text-slate-600">
        Al guardar, el comprobante #{entry.number} queda <strong>anulado</strong> y se crea uno nuevo, ya contabilizado, con la
        corrección. Así queda el rastro de quién cambió qué y cuándo.
        {!isManual && " Este asiento lo generó un documento: puede cambiar cuentas y descripciones, pero no la fecha ni el valor total."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!blockReason) mutation.mutate();
        }}
      >
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={!isManual} required />
          <Input placeholder="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} required />
          <Select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)}>
            <option value="">Sin centro de costo</option>
            {costCenters
              .filter((c) => c.isActive || c.id === entry.costCenterId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
          </Select>
        </div>
        <Table className="mb-3">
          <TableHead>
            <tr>
              <Th>Cuenta</Th>
              <Th>Débito</Th>
              <Th>Crédito</Th>
              <Th>Descripción</Th>
              <Th></Th>
            </tr>
          </TableHead>
          <TableBody>
            {lines.map((line, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                <Td className="pr-2">
                  <AccountCombobox accounts={accounts} value={line.accountId} onChange={(id) => updateLine(i, "accountId", id)} />
                </Td>
                <Td className="pr-2">
                  <Input type="number" className="w-32" value={line.debit} onChange={(e) => updateLine(i, "debit", e.target.value)} />
                </Td>
                <Td className="pr-2">
                  <Input type="number" className="w-32" value={line.credit} onChange={(e) => updateLine(i, "credit", e.target.value)} />
                </Td>
                <Td className="pr-2">
                  <Input value={line.description} onChange={(e) => updateLine(i, "description", e.target.value)} />
                </Td>
                <Td>
                  {lines.length > 2 && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                      Quitar
                    </Button>
                  )}
                </Td>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mb-3 text-sm text-slate-600">
          Débitos {formatCOP(debits)} · Créditos {formatCOP(credits)}
          {!isManual && ` · Total del documento ${formatCOP(originalTotal)}`}
        </p>
        <Input
          className="mb-3"
          placeholder="Motivo de la corrección (ej. la papelería va en 5195, no en 5135)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={500}
          required
        />
        {blockReason && (
          <Alert tone="warning" className="mb-3">
            {blockReason}
          </Alert>
        )}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setLines([...lines, { accountId: "", debit: "", credit: "", description: "" }])}
          >
            + Línea
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={Boolean(blockReason)}>
            Guardar corrección
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </form>
      {mutation.isError && (
        <Alert tone="danger" className="mt-3">
          {(mutation.error as Error).message}
        </Alert>
      )}
    </Card>
  );
}
