import { useRef, useState, type ChangeEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Table, TableBody, TableHead, TableRow, Td, Th } from "../../../components/ui/Table";
import { normalizeHeader, readSpreadsheet } from "../../../lib/spreadsheet";
import { reviewDianReceived, type DianReceivedRow, type DianReceivedStatus } from "../api/supplier.api";

const STATUS: Record<DianReceivedStatus, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  PENDIENTE: { label: "Por causar", tone: "danger" },
  POSIBLE: { label: "Posible", tone: "warning" },
  CAUSADA: { label: "Causada", tone: "success" },
  NOTA: { label: "Nota", tone: "neutral" },
};

const FILTERS: Array<{ value: DianReceivedStatus | "ALL"; label: string }> = [
  { value: "PENDIENTE", label: "Por causar" },
  { value: "POSIBLE", label: "Posibles" },
  { value: "CAUSADA", label: "Causadas" },
  { value: "NOTA", label: "Notas crédito/débito" },
  { value: "ALL", label: "Todas" },
];

/**
 * Causacion desde la DIAN: el representante legal exporta «Documentos recibidos» del portal de la DIAN y lo
 * sube aqui. Contapro dice que facturas de proveedores ya estan causadas y cuales faltan; «Causar» prellena la
 * compra con los datos del listado (proveedor, numero, fecha, IVA, total y CUFE).
 */
export function DianReceivedSection({ onClose, onCausar }: { onClose: () => void; onCausar: (row: DianReceivedRow) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<DianReceivedStatus | "ALL">("PENDIENTE");
  const [causedHere, setCausedHere] = useState<Set<string>>(new Set());
  const review = useMutation({
    mutationFn: async (file: File) => {
      const sheet = await readSpreadsheet(file, (v) => {
        const h = normalizeHeader(v).replace(/[^a-z0-9]/g, "");
        return h.startsWith("cufe") || h === "nitemisor" || h === "folio" || h === "total";
      });
      return reviewDianReceived([sheet.headers, ...sheet.rows.map((r) => r.cells)]);
    },
    onSuccess: () => setCausedHere(new Set()),
  });

  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) review.mutate(file);
  }

  const data = review.data;
  const rows = (data?.rows ?? []).filter((r) => filter === "ALL" || r.status === filter);

  return (
    <Card
      title="Facturas recibidas en la DIAN"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
        <li>
          El representante legal entra a <span className="font-medium">catalogo-vpfe.dian.gov.co</span> con su token, abre Documentos →{" "}
          <span className="font-medium">Recibidos</span>, elige el rango de fechas y pulsa «Exportar a Excel».
        </li>
        <li>Suba aquí ese Excel sin modificarlo. Contapro lo cruza con las compras y gastos ya registrados.</li>
        <li>
          En «Por causar», pulse <span className="font-medium">Causar</span>: se abre la compra con proveedor, número, fecha, IVA, total y CUFE. Elija la
          cuenta o los productos y registre. Si tiene el XML, súbalo con «Importar factura» para traer también el detalle.
        </li>
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleFile} />
        <Button onClick={() => fileRef.current?.click()} loading={review.isPending}>
          {data ? "Subir otro Excel" : "Subir Excel de la DIAN"}
        </Button>
      </div>
      {review.isError && (
        <Alert tone="danger" className="mt-3">
          {(review.error as Error).message}
        </Alert>
      )}
      {data && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Facturas recibidas" value={String(data.summary.invoices)} />
            <Stat label="Ya causadas" value={String(data.summary.caused)} />
            <Stat label="Posibles (revisar)" value={String(data.summary.possible)} />
            <Stat label="Por causar" value={`${data.summary.pending} · ${formatCOP(data.summary.pendingTotal)}`} strong />
          </div>
          {data.warnings.map((w) => (
            <Alert key={w} tone="info">
              {w}
            </Alert>
          ))}
          {data.summary.possible > 0 && (
            <Alert tone="warning">
              «Posible» = hay una compra o gasto del mismo proveedor por el mismo valor y fecha cercana, pero con otro número. Revise que sea la
              misma factura; si no lo es, cáusela.
            </Alert>
          )}
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Button key={f.value} size="sm" variant={filter === f.value ? "primary" : "secondary"} onClick={() => setFilter(f.value)}>
                {f.label}
              </Button>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-600">No hay documentos en este filtro.</p>
          ) : (
            <Table>
              <TableHead>
                <tr>
                  <Th>Fecha</Th>
                  <Th>Proveedor</Th>
                  <Th>Número</Th>
                  <Th className="text-right">IVA</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Estado</Th>
                  <Th />
                </tr>
              </TableHead>
              <TableBody>
                {rows.map((r) => {
                  const done = causedHere.has(r.cufe);
                  return (
                    <TableRow key={r.cufe}>
                      <Td className="whitespace-nowrap">{r.issueDate ?? "—"}</Td>
                      <Td>
                        <div className="font-medium text-slate-900">{r.issuerName}</div>
                        <div className="text-xs text-slate-500">
                          NIT {r.issuerNit}
                          {!r.supplier && r.kind === "INVOICE" ? " · no está creado como proveedor" : ""}
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap">
                        {r.number}
                        {r.kind !== "INVOICE" && <div className="text-xs text-slate-500">{r.typeLabel}</div>}
                      </Td>
                      <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(r.iva)}</Td>
                      <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(r.total)}</Td>
                      <Td>
                        <Badge tone={done ? "success" : STATUS[r.status].tone}>{done ? "Abierta para causar" : STATUS[r.status].label}</Badge>
                        {r.matchedLabel && <div className="mt-1 text-xs text-slate-500">{r.matchedLabel}</div>}
                      </Td>
                      <Td className="text-right">
                        {(r.status === "PENDIENTE" || r.status === "POSIBLE") && (
                          <Button
                            size="sm"
                            variant={r.status === "PENDIENTE" ? "primary" : "secondary"}
                            onClick={() => {
                              setCausedHere((prev) => new Set(prev).add(r.cufe));
                              onCausar(r);
                            }}
                          >
                            Causar
                          </Button>
                        )}
                      </Td>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          <p className="text-xs text-slate-500">
            Las notas crédito y débito de proveedores se muestran solo para consulta: regístrelas como ajuste a la compra o en Contabilidad.
          </p>
        </div>
      )}
    </Card>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 tabular-nums ${strong ? "font-semibold text-danger-700" : "font-medium text-slate-900"}`}>{value}</div>
    </div>
  );
}
