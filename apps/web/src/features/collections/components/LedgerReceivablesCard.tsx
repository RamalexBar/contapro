import { useQuery } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Spinner } from "../../../components/ui/Spinner";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { getTrialBalanceByThirdParty } from "../../accounting/api/accounting.api";
import type { StatementParty } from "../../accounting/components/ThirdPartyStatementDrawer";

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

/** Mismo documento, o el mismo con el digito de verificacion pegado (criterio del estado de cuenta). */
function sameDocument(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || (a.length === b.length + 1 && a.startsWith(b)) || (b.length === a.length + 1 && b.startsWith(a));
}

/**
 * Cartera segun los libros (cuentas 1305 Clientes) por tercero, comparada con las cuentas por cobrar
 * de Contapro. Solo lectura: sirve para ver lo que se debe aunque venga de saldos importados (ej.
 * Siigo) o de comprobantes manuales, que no crean una cuenta por cobrar cobrable desde esta pantalla.
 */
export function LedgerReceivablesCard({
  openReceivables,
  onStatement,
  asOf,
}: {
  /** Fecha de corte (aaaa-mm-dd); por defecto hoy. */
  asOf?: string;
  /** Saldo abierto en Contapro por documento del cliente (solo digitos). */
  openReceivables: Array<{ document: string; balance: number }>;
  onStatement: (party: StatementParty) => void;
}) {
  const today = asOf ?? todayStr();
  const { data, isLoading, error } = useQuery({
    queryKey: ["accounting", "trial-balance-third-party", "2000-01-01", today, ""],
    queryFn: () => getTrialBalanceByThirdParty("2000-01-01", today),
  });
  if (isLoading) return <Spinner />;
  if (error || !data) return null;

  const byParty = new Map<string, { name: string; document: string; ledger: number }>();
  for (const account of data.accounts.filter((a) => a.code.startsWith("1305"))) {
    for (const p of account.thirdParties) {
      const key = digits(p.document) || p.name;
      const current = byParty.get(key) ?? { name: p.name, document: p.document ?? "", ledger: 0 };
      current.ledger += p.closing;
      byParty.set(key, current);
    }
  }
  const rows = [...byParty.values()]
    .map((r) => {
      const doc = digits(r.document);
      const inContapro = openReceivables.filter((o) => sameDocument(o.document, doc)).reduce((s, o) => s + o.balance, 0);
      return { ...r, inContapro, withoutReceivable: Math.round((r.ledger - inContapro) * 100) / 100 };
    })
    .filter((r) => Math.abs(r.ledger) >= 1)
    .sort((a, b) => b.ledger - a.ledger);
  if (rows.length === 0) return null;

  const totalLedger = rows.reduce((s, r) => s + r.ledger, 0);
  const totalWithout = rows.reduce((s, r) => s + r.withoutReceivable, 0);

  return (
    <Card
      noPadding
      title={`Cartera según la contabilidad (cuenta 1305 Clientes)${asOf ? ` al ${asOf}` : ""}`}
      className="mt-6"
    >
      <p className="px-4 pt-3 text-sm text-slate-600">
        Lo que cada cliente debe según los libros: {formatCOP(totalLedger)}.
        {Math.abs(totalWithout) >= 1 && (
          <>
            {" "}
            La diferencia con las cuentas por cobrar de arriba es{" "}
            <span className="font-medium text-slate-900">{formatCOP(totalWithout)}</span>: saldos que no tienen una cuenta por cobrar en
            Contapro (por ejemplo, importados de otro programa o de comprobantes manuales) o abonos y retenciones registrados solo en la
            contabilidad.
          </>
        )}
      </p>
      <Table>
        <TableHead>
          <tr>
            <Th>Cliente</Th>
            <Th className="text-right">Saldo en contabilidad</Th>
            <Th className="text-right">Con cuenta por cobrar</Th>
            <Th className="text-right" title="Saldo en contabilidad menos lo que hay en cuentas por cobrar">
              Diferencia
            </Th>
            <Th className="text-right">Acciones</Th>
          </tr>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={`${r.document}-${r.name}`}>
              <Td>
                <div className="font-medium text-slate-900">{r.name}</div>
                {r.document && <div className="text-xs text-slate-600">{r.document}</div>}
              </Td>
              <Td className={`whitespace-nowrap text-right font-medium tabular-nums ${r.ledger < 0 ? "text-danger-700" : "text-slate-900"}`}>
                {formatCOP(r.ledger)}
              </Td>
              <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(r.inContapro)}</Td>
              <Td className={`whitespace-nowrap text-right tabular-nums ${Math.abs(r.withoutReceivable) >= 1 ? "font-medium text-warning-700" : "text-slate-600"}`}>
                {formatCOP(r.withoutReceivable)}
              </Td>
              <Td className="text-right">
                {r.document && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="whitespace-nowrap !bg-brand-50 !text-brand-700 hover:!bg-brand-100"
                    onClick={() => onStatement({ name: r.name, documentType: "", document: r.document })}
                  >
                    Estado de cuenta
                  </Button>
                )}
              </Td>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
        Saldo negativo = anticipo o pago de más del cliente. Esta tabla es solo de consulta: los cobros se registran en la lista de arriba.
      </p>
    </Card>
  );
}
