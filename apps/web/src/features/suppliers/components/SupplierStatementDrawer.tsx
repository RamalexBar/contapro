import { useQuery } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Drawer } from "../../../components/ui/Drawer";
import { Spinner } from "../../../components/ui/Spinner";
import { Alert } from "../../../components/ui/Alert";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { getTrialBalanceByThirdParty } from "../../accounting/api/accounting.api";
import type { SupplierRecord } from "../api/supplier.api";

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Desde 2000: cubre toda la historia (incluida la importada de Siigo, que arranca en 2020).
const FROM = "2000-01-01";

/**
 * Estado de cuenta del proveedor: cada cuenta contable que se ha movido con su NIT (debitos,
 * creditos y saldo), sacado del balance de prueba por tercero -- asi incluye tambien lo importado
 * de Siigo y los comprobantes manuales, no solo las compras registradas en Contapro.
 */
export function SupplierStatementDrawer({ supplier, onClose }: { supplier: SupplierRecord | null; onClose: () => void }) {
  const to = localDate(new Date());
  const { data, isLoading, error } = useQuery({
    queryKey: ["accounting", "trial-balance-third-party", FROM, to, ""],
    queryFn: () => getTrialBalanceByThirdParty(FROM, to),
    enabled: !!supplier,
  });

  const nit = supplier?.nit.replace(/\D/g, "") ?? "";
  const rows = (data?.accounts ?? []).flatMap((a) =>
    a.thirdParties
      .filter((p) => nit && (p.document ?? "").replace(/\D/g, "").startsWith(nit))
      .map((p) => ({ code: a.code, name: a.name, debit: p.debit, credit: p.credit, closing: p.closing })),
  );
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);

  return (
    <Drawer
      open={!!supplier}
      onClose={onClose}
      title={supplier ? `Estado de cuenta — ${supplier.name}` : ""}
      subtitle={supplier ? `${supplier.documentType} ${supplier.nit} · todas las cuentas movidas hasta ${to}` : undefined}
    >
      {isLoading && <Spinner />}
      {error && <Alert tone="danger">{(error as Error).message}</Alert>}
      {data && rows.length === 0 && <p className="text-sm text-slate-600">Este proveedor no tiene movimientos contables.</p>}
      {rows.length > 0 && (
        <Table>
          <TableHead>
            <tr>
              <Th>Cuenta</Th>
              <Th className="text-right">Débitos</Th>
              <Th className="text-right">Créditos</Th>
              <Th className="text-right">Saldo</Th>
            </tr>
          </TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={`${r.code}-${i}`}>
                <Td>
                  <span className="font-medium text-slate-900">{r.code}</span> <span className="text-slate-600">{r.name}</span>
                </Td>
                <Td className="text-right tabular-nums">{formatCOP(r.debit)}</Td>
                <Td className="text-right tabular-nums">{formatCOP(r.credit)}</Td>
                <Td className="text-right font-medium tabular-nums">{formatCOP(r.closing)}</Td>
              </TableRow>
            ))}
            <TableRow>
              <Td className="font-semibold text-slate-900">Totales</Td>
              <Td className="text-right font-semibold tabular-nums">{formatCOP(totalDebit)}</Td>
              <Td className="text-right font-semibold tabular-nums">{formatCOP(totalCredit)}</Td>
              <Td />
            </TableRow>
          </TableBody>
        </Table>
      )}
      <p className="mt-4 text-xs text-slate-600">
        Para ver comprobante por comprobante: Contabilidad → Reportes → Libro mayor, eligiendo la cuenta.
      </p>
    </Drawer>
  );
}
