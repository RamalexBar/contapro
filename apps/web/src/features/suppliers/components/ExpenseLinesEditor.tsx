import { formatCOP, round2 } from "@erp/shared-utils";
import { Trash2 } from "lucide-react";
import type { AccountRecord, WithholdingConceptRecord } from "../../accounting/api/accounting.api";
import { AccountCombobox } from "../../accounting/components/AccountCombobox";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";

/** Renglon "Gasto / Cuenta contable" como en el documento soporte de Siigo: cuenta, detalle, cantidad, valor y retencion. */
export interface ExpenseLine {
  accountId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  /** "" = sin retencion. */
  withholdingConceptId: string;
}

export const EMPTY_EXPENSE_LINE: ExpenseLine = { accountId: "", description: "", quantity: "1", unitPrice: "", withholdingConceptId: "" };

export function expenseLineAmount(line: ExpenseLine): number {
  return round2((Number(line.quantity) || 0) * (Number(line.unitPrice) || 0));
}

export function expenseLinesTotal(lines: ExpenseLine[]): number {
  return round2(lines.reduce((sum, l) => sum + expenseLineAmount(l), 0));
}

/** Que le falta al renglon para poder registrarlo (null = completo). */
export function expenseLineProblem(line: ExpenseLine): string | null {
  if (!line.accountId) return "falta la cuenta";
  if (!line.description.trim()) return "falta la descripción";
  if (!(Number(line.quantity) > 0)) return "la cantidad debe ser mayor que cero";
  if (!(Number(line.unitPrice) > 0)) return "falta el valor unitario";
  return null;
}

/** Base de cada retencion: suma de los renglones que la llevan (igual que el servidor). */
export function expenseLineWithholdingBases(lines: ExpenseLine[]): { withholdingConceptId: string; base: number }[] {
  const bases = new Map<string, number>();
  for (const l of lines) {
    if (l.withholdingConceptId) bases.set(l.withholdingConceptId, round2((bases.get(l.withholdingConceptId) ?? 0) + expenseLineAmount(l)));
  }
  return [...bases].map(([withholdingConceptId, base]) => ({ withholdingConceptId, base }));
}

const isCostOrExpense = (a: AccountRecord) => a.isActive && a.acceptsEntries && ["5", "6", "7"].includes(a.code[0] ?? "");

export function ExpenseLinesEditor({
  lines,
  onChange,
  accounts,
  concepts,
  canWithhold,
}: {
  lines: ExpenseLine[];
  onChange: (lines: ExpenseLine[]) => void;
  accounts: AccountRecord[];
  concepts: WithholdingConceptRecord[];
  canWithhold: boolean;
}) {
  const update = (index: number, patch: Partial<ExpenseLine>) => onChange(lines.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  return (
    <div>
      <div className="hidden grid-cols-[minmax(220px,2fr)_minmax(160px,2fr)_70px_120px_minmax(150px,1.2fr)_110px_32px] gap-2 px-1 pb-1 text-xs font-medium text-slate-500 lg:grid">
        <span>Cuenta contable</span>
        <span>Descripción</span>
        <span className="text-right">Cant.</span>
        <span className="text-right">Valor unitario</span>
        <span>Retención</span>
        <span className="text-right">Valor total</span>
        <span />
      </div>
      {lines.map((line, i) => (
        <div
          key={i}
          className="mb-2 grid grid-cols-2 items-center gap-2 rounded-lg border border-slate-200 p-2 lg:grid-cols-[minmax(220px,2fr)_minmax(160px,2fr)_70px_120px_minmax(150px,1.2fr)_110px_32px] lg:border-0 lg:p-0"
        >
          <div className="col-span-2 lg:col-span-1">
            <AccountCombobox
              accounts={accounts}
              value={line.accountId}
              onChange={(accountId) => update(i, { accountId })}
              filter={isCostOrExpense}
              placeholder="Código o nombre (clases 5, 6 y 7)..."
            />
          </div>
          <div className="col-span-2 lg:col-span-1">
            <Input
              aria-label={`Descripción renglón ${i + 1}`}
              placeholder="Ej. Flete descargue de madera"
              value={line.description}
              onChange={(e) => update(i, { description: e.target.value })}
            />
          </div>
          <Input
            aria-label={`Cantidad renglón ${i + 1}`}
            type="number"
            min={0}
            step="any"
            className="text-right"
            value={line.quantity}
            onChange={(e) => update(i, { quantity: e.target.value })}
          />
          <Input
            aria-label={`Valor unitario renglón ${i + 1}`}
            type="number"
            min={0}
            step="any"
            className="text-right"
            placeholder="0"
            value={line.unitPrice}
            onChange={(e) => update(i, { unitPrice: e.target.value })}
          />
          <div className="col-span-2 lg:col-span-1">
            <Select
              aria-label={`Retención renglón ${i + 1}`}
              value={line.withholdingConceptId}
              disabled={!canWithhold}
              onChange={(e) => update(i, { withholdingConceptId: e.target.value })}
            >
              <option value="">Sin retención</option>
              {concepts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.ratePercent}%)
                </option>
              ))}
            </Select>
          </div>
          <span className="text-right text-sm tabular-nums text-slate-900">{formatCOP(expenseLineAmount(line))}</span>
          <button
            type="button"
            aria-label={`Quitar renglón ${i + 1}`}
            title="Quitar renglón"
            className="justify-self-end rounded p-1 text-danger-500 hover:bg-danger-50 disabled:opacity-30"
            disabled={lines.length === 1}
            onClick={() => onChange(lines.filter((_, idx) => idx !== i))}
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <button type="button" className="mt-1 text-sm font-medium text-brand-600 hover:underline" onClick={() => onChange([...lines, { ...EMPTY_EXPENSE_LINE }])}>
        + Agregar otra línea
      </button>
    </div>
  );
}
