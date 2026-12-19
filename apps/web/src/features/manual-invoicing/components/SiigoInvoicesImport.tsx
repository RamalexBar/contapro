import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ImportSiigoInvoicesResult, SiigoInvoiceInput } from "@erp/shared-types";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { importSiigoInvoices } from "../api/manual-invoicing.api";
import { matchCufes, parseCufeText, readSiigoSalesInvoices, type CufeEntry } from "../lib/siigo-invoices";

const BATCH = 200;

/**
 * Trae el historial de facturas de venta de Siigo como facturas (no solo comprobantes): se amarran a los comprobantes
 * contables ya importados, no se vuelven a contabilizar ni se envian a la DIAN. Siempre muestra primero una revision.
 */
export function SiigoInvoicesImport({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [invoices, setInvoices] = useState<SiigoInvoiceInput[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [cufeEntries, setCufeEntries] = useState<CufeEntry[]>([]);
  const [cufeListComplete, setCufeListComplete] = useState(false);
  const [preview, setPreview] = useState<ImportSiigoInvoicesResult | null>(null);
  const [done, setDone] = useState<ImportSiigoInvoicesResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cufes = matchCufes(invoices, cufeEntries);

  async function run(dryRun: boolean): Promise<ImportSiigoInvoicesResult> {
    const total: ImportSiigoInvoicesResult = {
      dryRun,
      total: 0,
      created: 0,
      alreadyImported: 0,
      customersCreated: 0,
      withoutJournal: [],
      withCufe: 0,
      notSent: [],
      totalMismatches: [],
      errors: [],
    };
    for (let i = 0; i < invoices.length; i += BATCH) {
      setBusy(`${dryRun ? "Revisando" : "Importando"} facturas ${i + 1}–${Math.min(i + BATCH, invoices.length)} de ${invoices.length}`);
      const r = await importSiigoInvoices({ invoices: invoices.slice(i, i + BATCH), cufes: cufes.matched, cufeListComplete, dryRun });
      total.total += r.total;
      total.created += r.created;
      total.alreadyImported += r.alreadyImported;
      total.customersCreated += r.customersCreated;
      total.withCufe += r.withCufe;
      total.withoutJournal.push(...r.withoutJournal);
      total.notSent.push(...r.notSent);
      total.totalMismatches.push(...r.totalMismatches);
      total.errors.push(...r.errors);
    }
    return total;
  }

  async function onInvoicesFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setPreview(null);
    setDone(null);
    try {
      const parsed = await readSiigoSalesInvoices(file);
      if (parsed.invoices.length === 0) throw new Error("El archivo no tiene facturas de venta");
      setInvoices(parsed.invoices);
      setSkipped(parsed.skippedOtherTypes);
    } catch (e) {
      setInvoices([]);
      setError(e instanceof Error ? e.message : "No se pudo leer el archivo");
    }
  }

  async function onCufeFiles(files: FileList | null) {
    if (!files?.length) return;
    const entries: CufeEntry[] = [];
    for (const f of Array.from(files)) entries.push(...parseCufeText(await f.text()));
    setCufeEntries((prev) => [...prev.filter((p) => !entries.some((e) => e.consecutive === p.consecutive)), ...entries]);
    setPreview(null);
  }

  async function review() {
    setError(null);
    try {
      setDone(null);
      setPreview(await run(true));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo revisar");
    } finally {
      setBusy(null);
    }
  }

  async function confirm() {
    setError(null);
    try {
      const r = await run(false);
      setDone(r);
      setPreview(null);
      await queryClient.invalidateQueries({ queryKey: ["manual-invoices"] });
      await queryClient.invalidateQueries({ queryKey: ["customers"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo importar");
    } finally {
      setBusy(null);
    }
  }

  const sum = invoices.reduce((s, i) => s + i.items.reduce((t, l) => t + l.total, 0), 0);
  const shown = preview ?? done;

  return (
    <Card
      title="Importar facturas de venta de Siigo"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div className="space-y-4 text-sm text-slate-700">
        <p>
          En Siigo: <strong>Reportes → Movimiento facturas de venta</strong>, filtre por año y descargue el Excel. Las facturas quedan
          aquí con su número de Siigo (FV-…), cliente, líneas, IVA y vendedor, amarradas a los comprobantes contables que ya se
          importaron: <strong>no se vuelven a contabilizar ni se envían a la DIAN</strong>. Importar dos veces no duplica.
        </p>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="font-medium text-slate-900">1. Excel de Siigo (Movimiento facturas de venta)</span>
            <input type="file" accept=".xlsx,.xls,.csv" className="mt-1 block w-full text-sm" onChange={(e) => void onInvoicesFile(e.target.files?.[0])} />
          </label>
          <label className="block">
            <span className="font-medium text-slate-900">2. Opcional: XML de las facturas (para el CUFE)</span>
            <input type="file" accept=".xml,.txt" multiple className="mt-1 block w-full text-sm" onChange={(e) => void onCufeFiles(e.target.files)} />
            <span className="mt-1 block text-xs text-slate-600">
              Siigo → Informes de facturación electrónica. Con el CUFE quedan como aceptadas por la DIAN; las del mismo rango que no
              tengan CUFE quedan como «no enviadas a la DIAN» y no cuentan como venta.
            </span>
          </label>
        </div>

        {cufeEntries.length > 0 && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={cufeListComplete}
              onChange={(e) => {
                setCufeListComplete(e.target.checked);
                setPreview(null);
              }}
            />
            <span>
              Cargué los XML de <strong>todas</strong> las facturas que llegaron a la DIAN: las que no tengan CUFE se marcan como «no
              enviadas a la DIAN» y no cuentan como venta.
            </span>
          </label>
        )}

        {error && <Alert tone="danger">{error}</Alert>}

        {invoices.length > 0 && (
          <Alert tone="info">
            {invoices.length} facturas de venta por {formatCOP(sum)} ({invoices[invoices.length - 1]!.issueDate} a {invoices[0]!.issueDate})
            {skipped > 0 && ` · ${skipped} filas de otros tipos se ignoran`}
            {cufeEntries.length > 0 && ` · ${cufes.matched.length} con CUFE`}
            {cufes.unmatched.length > 0 && ` · CUFE sin factura en el archivo: ${cufes.unmatched.join(", ")}`}
          </Alert>
        )}

        {shown && (
          <div className="space-y-2">
            <Alert tone={shown.dryRun ? "info" : "success"}>
              {shown.dryRun ? "Revisión (todavía no se ha grabado nada)" : "Importación terminada"}: {shown.created} {shown.dryRun ? "facturas nuevas" : "facturas creadas"}
              {shown.alreadyImported > 0 && `, ${shown.alreadyImported} ya estaban importadas`}
              {shown.customersCreated > 0 && `, ${shown.customersCreated} clientes ${shown.dryRun ? "por crear" : "creados"}`}
              {shown.withCufe > 0 && `, ${shown.withCufe} con CUFE`}.
            </Alert>
            {shown.notSent.length > 0 && <Alert tone="warning">No llegaron a la DIAN (no cuentan como venta): {shown.notSent.join(", ")}</Alert>}
            {shown.withoutJournal.length > 0 && (
              <Alert tone="warning">
                Sin comprobante contable de Siigo importado (quedan sin amarrar a la contabilidad): {shown.withoutJournal.slice(0, 20).join(", ")}
                {shown.withoutJournal.length > 20 && ` y ${shown.withoutJournal.length - 20} más`}. Importe primero los comprobantes en
                Contabilidad → Importar de Siigo.
              </Alert>
            )}
            {shown.totalMismatches.length > 0 && (
              <Alert tone="warning">
                Las líneas no suman el total de Siigo en: {shown.totalMismatches.map((m) => `${m.reference} (${formatCOP(m.lines)} vs ${formatCOP(m.siigo)})`).join(", ")}
              </Alert>
            )}
            {shown.errors.length > 0 && (
              <Table>
                <TableHead>
                  <tr>
                    <Th>Factura</Th>
                    <Th>Error</Th>
                  </tr>
                </TableHead>
                <TableBody>
                  {shown.errors.map((e) => (
                    <TableRow key={e.reference}>
                      <Td>{e.reference}</Td>
                      <Td className="text-danger-700">{e.message}</Td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={invoices.length === 0 || !!busy} loading={!!busy && !preview} onClick={() => void review()}>
            Revisar
          </Button>
          <Button disabled={!preview || preview.created === 0 || !!busy} loading={!!busy && !!preview} onClick={() => void confirm()}>
            Importar {preview ? `${preview.created} facturas` : ""}
          </Button>
          {busy && <span className="text-xs text-slate-600">{busy}…</span>}
        </div>
      </div>
    </Card>
  );
}
