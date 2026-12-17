import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ImportChartOfAccountsResult, ImportSiigoEntriesResult } from "@erp/shared-types";
import { History, Upload } from "lucide-react";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Alert } from "../../../components/ui/Alert";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { formatCOP } from "@erp/shared-utils";
import { importChartOfAccounts, importSiigoEntries, listAccounts } from "../api/accounting.api";
import { chunk, readSiigoFiles, type SiigoParsed } from "../lib/siigo-import";

const BATCH_SIZE = 200;

interface Totals {
  created: number;
  alreadyImported: number;
  customersCreated: number;
  suppliersCreated: number;
  errors: ImportSiigoEntriesResult["errors"];
}

const emptyTotals = (): Totals => ({ created: 0, alreadyImported: 0, customersCreated: 0, suppliersCreated: 0, errors: [] });

/**
 * Pasa la contabilidad historica de Siigo a Contapro, comprobante por comprobante, con su tercero
 * en cada linea. Se suben los auxiliares por cuenta (uno por ano) y, opcional, el plan de cuentas;
 * "Revisar" muestra lo que se va a crear sin guardar nada; "Importar" crea las cuentas que falten y
 * luego los comprobantes por lotes. Importar dos veces no duplica (ver ImportSiigoEntriesUseCase).
 */
export function SiigoImportCard() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [parsed, setParsed] = useState<SiigoParsed | null>(null);
  const [readError, setReadError] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [newAccounts, setNewAccounts] = useState<{ code: string; name: string }[] | null>(null);
  const [chartPreview, setChartPreview] = useState<ImportChartOfAccountsResult | null>(null);
  const [preview, setPreview] = useState<Totals | null>(null);
  const [done, setDone] = useState<Totals | null>(null);

  const entries = useMemo(
    () => (parsed ? parsed.entries.filter((e) => !until || e.date <= until) : []),
    [parsed, until]
  );
  const byYear = useMemo(() => {
    const map = new Map<string, { count: number; debit: number }>();
    for (const e of entries) {
      const y = e.date.slice(0, 4);
      const row = map.get(y) ?? { count: 0, debit: 0 };
      row.count += 1;
      row.debit += e.lines.reduce((s, l) => s + l.debit, 0);
      map.set(y, row);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [entries]);

  function resetResults() {
    setNewAccounts(null);
    setChartPreview(null);
    setPreview(null);
    setError("");
  }

  async function onFiles(list: FileList | null) {
    resetResults();
    setDone(null);
    setParsed(null);
    setReadError("");
    if (!list || list.length === 0) return;
    try {
      const result = await readSiigoFiles([...list]);
      if (result.entries.length === 0) throw new Error("No se encontraron comprobantes en los archivos");
      setParsed(result);
    } catch (err) {
      setReadError(err instanceof Error ? err.message : "No se pudieron leer los archivos");
    }
  }

  async function plannedAccounts() {
    const existing = new Set((await listAccounts()).data.map((a) => a.code));
    const usedCodes = new Set(entries.flatMap((e) => e.lines.map((l) => l.accountCode)));
    // Las cuentas usadas que faltan y sus grupos (si el plan de cuentas los trae).
    return [...parsed!.accounts.entries()]
      .filter(([code]) => !existing.has(code) && [...usedCodes].some((u) => u.startsWith(code)))
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  async function sumBatches(dryRun: boolean): Promise<Totals> {
    const totals = emptyTotals();
    const batches = chunk(entries, BATCH_SIZE);
    for (let i = 0; i < batches.length; i++) {
      setBusy(`${dryRun ? "Revisando" : "Importando"} comprobantes: lote ${i + 1} de ${batches.length}`);
      const r = await importSiigoEntries({ entries: batches[i]!, dryRun });
      if (r.missingAccounts.length > 0) throw new Error(`Faltan cuentas en el plan de cuentas: ${r.missingAccounts.join(", ")}`);
      totals.created += r.created;
      totals.alreadyImported += r.alreadyImported;
      totals.customersCreated += r.customersCreated;
      totals.suppliersCreated += r.suppliersCreated;
      totals.errors.push(...r.errors);
    }
    return totals;
  }

  async function review() {
    resetResults();
    try {
      setBusy("Revisando plan de cuentas");
      const accounts = await plannedAccounts();
      setNewAccounts(accounts);
      if (accounts.length > 0) {
        setChartPreview(await importChartOfAccounts({ rows: accounts, rowNumbers: accounts.map((_, i) => i + 2), dryRun: true }));
      } else {
        // Con todas las cuentas creadas se puede validar cada comprobante (periodo, cuadre) sin guardar.
        setPreview(await sumBatches(true));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo revisar");
    } finally {
      setBusy("");
    }
  }

  async function runImport() {
    setError("");
    try {
      if (newAccounts && newAccounts.length > 0) {
        setBusy("Creando cuentas");
        const chart = await importChartOfAccounts({ rows: newAccounts, rowNumbers: newAccounts.map((_, i) => i + 2), dryRun: false });
        if (chart.errors.length > 0) {
          setChartPreview(chart);
          throw new Error("No se pudieron crear todas las cuentas: revisa la lista y vuelve a intentar");
        }
      }
      const totals = await sumBatches(false);
      setDone(totals);
      setPreview(null);
      setChartPreview(null);
      setNewAccounts(null);
      queryClient.invalidateQueries({ queryKey: ["accounting"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo importar");
    } finally {
      setBusy("");
    }
  }

  if (!open) {
    return (
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <History className="mt-0.5 shrink-0 text-brand-600" size={20} />
            <div>
              <p className="text-sm font-medium text-slate-900">Traer la contabilidad historica desde Siigo</p>
              <p className="text-sm text-slate-500">Cada comprobante de Siigo (facturas, compras, recibos, notas) con su tercero, ano por ano.</p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            <Upload size={16} className="mr-1.5 inline" />
            Importar de Siigo
          </Button>
        </div>
      </Card>
    );
  }

  const chartErrors = chartPreview?.errors ?? [];
  const canImport = !busy && parsed && entries.length > 0 && (newAccounts !== null) && chartErrors.length === 0;

  return (
    <Card
      title="Importar contabilidad desde Siigo"
      actions={
        <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cerrar
        </Button>
      }
    >
      <div className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            En Siigo: Reportes &gt; Contables &gt; <b>Movimiento auxiliar por cuenta contable en Excel</b>. Elige el ano, marca "Incluye
            cierre" y genera el Excel. Repite con cada ano.
          </li>
          <li>Opcional: el Excel del plan de cuentas (columnas codigo y nombre) para que los grupos queden con su nombre.</li>
          <li>Sube todos los archivos juntos. Pulsa "Revisar": no se guarda nada hasta que pulses "Importar".</li>
          <li>Si ya llevas movimientos en Contapro, pon la fecha "Importar hasta" del dia anterior al que empezaste aqui.</li>
        </ol>

        <input
          type="file"
          multiple
          accept=".xlsx,.xls"
          onChange={(e) => {
            void onFiles(e.target.files);
            e.target.value = "";
          }}
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-100"
        />
        {readError && <Alert tone="danger">{readError}</Alert>}

        {parsed && (
          <>
            <ul className="space-y-0.5 text-sm text-slate-600">
              {parsed.files.map((f) => (
                <li key={f.name} className={f.kind === "unknown" ? "text-red-600" : undefined}>
                  <span className="font-medium">{f.name}</span>: {f.detail}
                </li>
              ))}
            </ul>

            <div className="max-w-xs">
              <Input
                type="date"
                label="Importar hasta (incluida), opcional"
                value={until}
                onChange={(e) => {
                  setUntil(e.target.value);
                  resetResults();
                }}
              />
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <Table>
                <TableHead>
                  <tr>
                    <Th>Ano</Th>
                    <Th className="text-right">Comprobantes</Th>
                    <Th className="text-right">Total debitos</Th>
                  </tr>
                </TableHead>
                <TableBody>
                  {byYear.map(([year, row]) => (
                    <TableRow key={year}>
                      <Td>{year}</Td>
                      <Td className="text-right">{row.count}</Td>
                      <Td className="text-right">{formatCOP(row.debit)}</Td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={!!busy || entries.length === 0} onClick={() => void review()}>
                Revisar
              </Button>
              <Button disabled={!canImport} onClick={() => void runImport()}>
                Importar {entries.length} comprobantes
              </Button>
            </div>
          </>
        )}

        {busy && <Alert tone="info">{busy}...</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}

        {newAccounts && newAccounts.length > 0 && (
          <Alert tone={chartErrors.length > 0 ? "danger" : "info"}>
            Se crearan {newAccounts.length} cuentas que hoy no estan en tu plan de cuentas:{" "}
            {newAccounts.map((a) => `${a.code} ${a.name}`).join(" · ")}
            {chartErrors.length > 0 && <> — Problemas: {chartErrors.flatMap((e) => e.messages).join("; ")}</>}
          </Alert>
        )}
        {newAccounts && newAccounts.length === 0 && !preview && !busy && !error && <Alert tone="info">Todas las cuentas ya existen.</Alert>}

        {preview && (
          <Alert tone={preview.errors.length > 0 ? "warning" : "success"}>
            Listo para importar: {preview.created} comprobantes nuevos, {preview.alreadyImported} ya importados antes,{" "}
            {preview.customersCreated} clientes y {preview.suppliersCreated} proveedores nuevos.
            {preview.errors.length > 0 && ` ${preview.errors.length} comprobantes no se pueden importar (ver lista).`}
          </Alert>
        )}

        {done && (
          <Alert tone={done.errors.length > 0 ? "warning" : "success"}>
            Importados {done.created} comprobantes ({done.alreadyImported} ya estaban), {done.customersCreated} clientes y{" "}
            {done.suppliersCreated} proveedores nuevos.
            {done.errors.length > 0 && ` ${done.errors.length} no se importaron (ver lista).`}
          </Alert>
        )}

        {(preview ?? done) && (preview ?? done)!.errors.length > 0 && (
          <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200">
            <Table>
              <TableHead>
                <tr>
                  <Th>Comprobante</Th>
                  <Th>Problema</Th>
                </tr>
              </TableHead>
              <TableBody>
                {(preview ?? done)!.errors.map((e) => (
                  <TableRow key={e.reference}>
                    <Td>{e.reference}</Td>
                    <Td>{e.message}</Td>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </Card>
  );
}
