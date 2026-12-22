import { formatCOP, round2 } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { AccountCombobox } from "../../accounting/components/AccountCombobox";
import type { AccountRecord } from "../../accounting/api/accounting.api";
import type { PurchaseEntryPreview } from "../api/supplier.api";

interface PurchaseEntryPreviewCardProps {
  preview: PurchaseEntryPreview;
  accounts: AccountRecord[];
  /** Cuentas cambiadas a mano: clave del renglon -> id de la cuenta. */
  overrides: Record<string, string>;
  onChangeAccount: (key: string, accountId: string) => void;
  onClose: () => void;
}

/**
 * «Ver contabilizacion» (como Siigo): el comprobante que va a quedar, antes de crear la compra o el
 * documento soporte. Cada cuenta se puede cambiar; los valores salen del documento y no se tocan.
 */
export function PurchaseEntryPreviewCard({ preview, accounts, overrides, onChangeAccount, onClose }: PurchaseEntryPreviewCardProps) {
  const totalDebit = round2(preview.lines.reduce((sum, l) => sum + l.debit, 0));
  const totalCredit = round2(preview.lines.reduce((sum, l) => sum + l.credit, 0));
  // La cuenta elegida puede no estar en el catalogo cargado (ej. una estandar recien creada): se muestra igual.
  const known = new Set(accounts.map((a) => a.id));
  const accountsWithLines = [
    ...accounts,
    ...preview.lines
      .filter((l) => !known.has(l.accountId))
      .map((l) => ({ id: l.accountId, code: l.accountCode, name: l.accountName, type: "LIABILITY" as const, parentId: null, level: 4, isActive: true, acceptsEntries: true })),
  ];

  return (
    <Card className="mt-4 border-brand-200">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Contabilización</h3>
          <p className="text-xs text-slate-500">
            Así queda el comprobante. Puede cambiar la cuenta de cualquier renglón; los valores salen del documento.
          </p>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
              <th className="py-2 pr-2">Cuenta contable</th>
              <th className="py-2 pr-2">Detalle</th>
              <th className="py-2 pr-2 text-right">Débito</th>
              <th className="py-2 text-right">Crédito</th>
            </tr>
          </thead>
          <tbody>
            {preview.lines.map((line) => {
              const changed = Boolean(overrides[line.key]);
              return (
                <tr key={line.key} className="border-b border-slate-100 align-top">
                  <td className="w-[45%] py-2 pr-2">
                    <AccountCombobox
                      accounts={accountsWithLines}
                      value={overrides[line.key] ?? line.accountId}
                      onChange={(id) => onChangeAccount(line.key, id)}
                    />
                    {changed && <p className="mt-1 text-xs text-brand-600">Cuenta cambiada a mano</p>}
                  </td>
                  <td className="py-2 pr-2 text-slate-600">{line.description}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{line.debit > 0 ? formatCOP(line.debit) : ""}</td>
                  <td className="py-2 text-right tabular-nums">{line.credit > 0 ? formatCOP(line.credit) : ""}</td>
                </tr>
              );
            })}
            <tr className="font-semibold text-slate-900">
              <td className="py-2" colSpan={2}>
                Sumas iguales
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{formatCOP(totalDebit)}</td>
              <td className="py-2 text-right tabular-nums">{formatCOP(totalCredit)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {preview.paymentLines.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-sm font-semibold text-slate-900">Pago de contado (comprobante aparte, misma fecha)</p>
          <p className="mb-2 text-xs text-slate-500">La caja o el banco se cambian arriba, en «Forma de pago».</p>
          <table className="w-full text-sm">
            <tbody>
              {preview.paymentLines.map((line, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="w-[45%] py-1.5 pr-2">
                    {line.accountCode} {line.accountName}
                  </td>
                  <td className="py-1.5 pr-2 text-slate-600">{line.description}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{line.debit > 0 ? formatCOP(line.debit) : ""}</td>
                  <td className="py-1.5 text-right tabular-nums">{line.credit > 0 ? formatCOP(line.credit) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {preview.skippedWithholdings.length > 0 && (
        <Alert tone="warning" className="mt-3">
          No se practican: {preview.skippedWithholdings.join("; ")}.
        </Alert>
      )}
    </Card>
  );
}
