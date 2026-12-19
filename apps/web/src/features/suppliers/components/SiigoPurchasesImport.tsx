import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { importSiigoPurchases, type ImportSiigoPurchasesResult } from "../api/supplier.api";

/**
 * Compras -> Importar de Siigo: convierte en compras (con su cuenta por pagar y sus pagos) los comprobantes FC, DS y
 * RP que ya trajo «Importar de Siigo» en Contabilidad. Primero muestra lo que haria (sin guardar nada), despues importa.
 */
export function SiigoPurchasesImport({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const preview = useMutation({ mutationFn: () => importSiigoPurchases(true) });
  const run = useMutation({
    mutationFn: () => importSiigoPurchases(false),
    onSuccess: () => {
      for (const key of ["purchases", "accounts-payable", "supplier-payments", "suppliers"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
  const result = run.data ?? preview.data;

  return (
    <Card
      title="Importar compras y pagos de Siigo"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <p className="text-sm text-slate-600">
        Toma los comprobantes de Siigo que ya están en la contabilidad (Contabilidad → Importar de Siigo) y crea cada factura de compra
        (FC) y documento soporte (DS) como compra, con su cuenta por pagar, y cada recibo de pago (RP) como pago al proveedor. No
        vuelve a contabilizar nada ni envía nada a la DIAN, y si se repite no duplica.
      </p>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={() => preview.mutate()} loading={preview.isPending} disabled={run.isSuccess}>
          Revisar qué se importaría
        </Button>
        {preview.data && !run.isSuccess && preview.data.created > 0 && (
          <Button onClick={() => run.mutate()} loading={run.isPending}>
            Importar {preview.data.created} compras
          </Button>
        )}
      </div>
      {(preview.error || run.error) && (
        <Alert tone="danger" className="mt-3">
          {((run.error ?? preview.error) as Error).message}
        </Alert>
      )}
      {result && <Summary result={result} />}
    </Card>
  );
}

function Summary({ result }: { result: ImportSiigoPurchasesResult }) {
  const verb = result.dryRun ? "Se importarían" : "Se importaron";
  return (
    <div className="mt-4 space-y-2 text-sm text-slate-700">
      {result.purchases === 0 ? (
        <Alert tone="warning">No hay comprobantes FC/DS de Siigo en la contabilidad. Primero importe la contabilidad de Siigo.</Alert>
      ) : (
        <Alert tone={result.dryRun ? "info" : "success"}>
          {verb} <strong>{result.created}</strong> compras con <strong>{result.payments}</strong> pagos
          {result.alreadyImported > 0 && ` (${result.alreadyImported} ya estaban importadas)`}. {result.paidInFull} quedan pagadas y{" "}
          {result.openPayables} con saldo pendiente por {formatCOP(result.openBalance)}
          {result.suppliersCreated > 0 && `; se crean ${result.suppliersCreated} proveedores`}.
        </Alert>
      )}
      {result.unmatchedPayments.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            {result.unmatchedPayments.length} pagos de Siigo no se amarraron a una compra (anticipos o pagos de otra cosa): siguen en la contabilidad
          </summary>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {result.unmatchedPayments.map((u, i) => (
              <li key={`${u.reference}-${i}`}>
                {u.reference} · {u.supplierName} · {u.invoice || "sin factura"} · {formatCOP(u.amount)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {result.skipped.length > 0 && (
        <p className="text-xs">Sin importar: {result.skipped.map((s) => `${s.reference} (${s.reason})`).join(", ")}</p>
      )}
      {result.errors.length > 0 && (
        <Alert tone="danger">
          {result.errors.length} con error: {result.errors.slice(0, 5).map((e) => `${e.reference}: ${e.message}`).join("; ")}
        </Alert>
      )}
    </div>
  );
}
