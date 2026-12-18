import { useState } from "react";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { createSupplier, type SupplierRecord } from "../api/supplier.api";
import { downloadSupplierTemplate, normalizeSupplierNit, readSupplierSheet, type SupplierImportRow } from "../lib/supplier-import";

type RowResult = { ok: true } | { ok: false; message: string };

/**
 * Carga varios proveedores desde Excel o CSV: la plantilla propia o el listado de terceros
 * exportado de otro programa (ej. Siigo). Revisa todo en el navegador, muestra fila por fila que se
 * va a crear, y solo al confirmar crea uno por uno con el mismo endpoint del formulario. Los
 * documentos que ya existen se saltan, no se tocan.
 */
export function SupplierImportCard({ existing }: { existing: SupplierRecord[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<SupplierImportRow[] | null>(null);
  const [readError, setReadError] = useState("");
  const [running, setRunning] = useState(false);
  const [confirmDialog, confirm] = useConfirm();
  const [results, setResults] = useState<Map<number, RowResult>>(new Map());

  const existingDocs = new Set(existing.map((s) => normalizeSupplierNit(s.documentType, s.nit)));
  const isExisting = (r: SupplierImportRow) => existingDocs.has(r.nit);
  const toCreate = (rows ?? []).filter((r) => r.input && !r.notSupplier && !isExisting(r) && !results.get(r.rowNumber)?.ok);
  const withErrors = (rows ?? []).filter((r) => r.errors.length > 0);

  async function onFile(file: File | undefined) {
    setRows(null);
    setReadError("");
    setResults(new Map());
    if (!file) return;
    setFileName(file.name);
    try {
      const parsed = await readSupplierSheet(file);
      if (parsed.missingColumns.length > 0) throw new Error(`No se encontraron las columnas: ${parsed.missingColumns.join(", ")}. Use la plantilla.`);
      if (parsed.rows.length === 0) throw new Error("El archivo no tiene proveedores debajo del encabezado");
      setRows(parsed.rows);
    } catch (err) {
      setReadError(err instanceof Error ? err.message : "No se pudo leer el archivo");
    }
  }

  async function runImport() {
    const ok = await confirm({
      title: `¿Crear ${toCreate.length} proveedores?`,
      message: "Se crean con los datos del archivo. Las filas con errores no se importan.",
      confirmLabel: `Crear ${toCreate.length} proveedores`,
    });
    if (!ok) return;
    setRunning(true);
    const next = new Map(results);
    for (const row of toCreate) {
      try {
        await createSupplier(row.input!);
        next.set(row.rowNumber, { ok: true });
      } catch (err) {
        next.set(row.rowNumber, { ok: false, message: err instanceof Error ? err.message : "Error al crear" });
      }
      setResults(new Map(next));
    }
    setRunning(false);
    queryClient.invalidateQueries({ queryKey: ["suppliers"] });
  }

  const created = [...results.values()].filter((r) => r.ok).length;
  const failed = [...results.values()].filter((r) => !r.ok).length;

  if (!open) {
    return (
      <Card>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="mt-0.5 shrink-0 text-brand-600" size={20} />
            <div>
              <p className="text-sm font-medium text-slate-900">Importar proveedores desde Excel</p>
              <p className="text-sm text-slate-500">Cargue varios de una vez con la plantilla, o suba el listado de terceros exportado de Siigo u otro programa.</p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            <Upload size={16} className="mr-1.5 inline" />
            Importar
          </Button>
        </div>
      </Card>
    );
  }

  function statusOf(r: SupplierImportRow) {
    const result = results.get(r.rowNumber);
    if (result?.ok) return <Badge tone="success">Creado</Badge>;
    if (result && !result.ok) return <span className="text-xs text-danger-600">{result.message}</span>;
    if (r.errors.length > 0) return <span className="text-xs text-danger-600">{r.errors.join(" · ")}</span>;
    if (r.notSupplier) return <Badge tone="neutral">Es cliente, se omite</Badge>;
    if (isExisting(r)) return <Badge tone="neutral">Ya existe, se omite</Badge>;
    return (
      <div className="space-y-0.5">
        <Badge tone="info">Se crea</Badge>
        {r.warnings.map((w) => (
          <p key={w} className="text-xs text-warning-700">{w}</p>
        ))}
      </div>
    );
  }

  function taxLabel(r: SupplierImportRow) {
    if (!r.input) return "-";
    const parts = [
      r.input.isObligatedToInvoice ? "Factura electrónica" : "Documento soporte",
      r.input.incomeTaxDeclarant ? "Declarante" : "No declarante",
      r.input.simpleTaxRegime ? "Régimen simple" : null,
      r.input.selfWithholder ? "Autorretenedor" : null,
      r.input.largeTaxpayer ? "Gran contribuyente" : null,
    ];
    return parts.filter(Boolean).join(" · ");
  }

  return (
    <>
    {confirmDialog}
    <Card
      title="Importar proveedores desde Excel"
      actions={
        <Button variant="ghost" size="sm" disabled={running} onClick={() => { setRows(null); setResults(new Map()); setOpen(false); }}>
          Cerrar
        </Button>
      }
    >
      <div className="space-y-4">
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
          <li>
            Si viene de Siigo u otro programa, exporte el listado de terceros a Excel y súbalo tal cual. Si no, descargue la{" "}
            <button type="button" className="font-medium text-brand-600 hover:underline" onClick={() => void downloadSupplierTemplate()}>
              <Download size={14} className="mr-0.5 inline" />
              plantilla
            </button>{" "}
            y llene un proveedor por fila (borre las filas de ejemplo).
          </li>
          <li>Solo el nombre y el NIT o cédula son obligatorios. El municipio puede ir por nombre (Pereira) o por código DANE.</li>
          <li>
            Si no vienen las columnas tributarias: con NIT queda como obligado a facturar; con cédula, como no obligado (sus compras llevan
            documento soporte). Todos quedan como declarantes de renta. Revíselo en la lista antes de crear.
          </li>
          <li>Suba el archivo, revise la lista y pulse "Crear proveedores". Los que ya existen no se tocan.</li>
        </ol>

        <input
          type="file"
          accept=".xlsx,.xls,.csv,.txt"
          disabled={running}
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-brand-700 hover:file:bg-brand-100"
        />

        {readError && <Alert tone="danger">{readError}</Alert>}

        {rows && (
          <>
            <p className="text-sm text-slate-600">
              <span className="font-medium text-slate-900">{fileName}</span>: {rows.length} filas leídas.
            </p>
            {withErrors.length > 0 && (
              <Alert tone="warning">
                {withErrors.length === 1 ? "1 fila tiene errores y no se va a crear" : `${withErrors.length} filas tienen errores y no se van a crear`}.
                Corríjalas en el archivo y vuelva a subirlo (las que ya se crearon se omiten solas).
              </Alert>
            )}
            {results.size > 0 && !running && (
              <Alert tone={failed > 0 ? "warning" : "success"}>
                {created} proveedores creados{failed > 0 ? `, ${failed} con error (vea el detalle en la lista)` : ""}.
              </Alert>
            )}
            <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200">
              <Table>
                <TableHead>
                  <tr>
                    <Th>Fila</Th>
                    <Th>Documento</Th>
                    <Th>Nombre</Th>
                    <Th>Calidad tributaria</Th>
                    <Th>Resultado</Th>
                  </tr>
                </TableHead>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.rowNumber}>
                      <Td>{r.rowNumber}</Td>
                      <Td>
                        {r.documentType} {r.nit}
                      </Td>
                      <Td>{r.name || "-"}</Td>
                      <Td className="text-xs">{taxLabel(r)}</Td>
                      <Td>{statusOf(r)}</Td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Button disabled={toCreate.length === 0} loading={running} onClick={() => void runImport()}>
              Crear proveedores {toCreate.length > 0 ? `(${toCreate.length})` : ""}
            </Button>
          </>
        )}
      </div>
    </Card>
    </>
  );
}
