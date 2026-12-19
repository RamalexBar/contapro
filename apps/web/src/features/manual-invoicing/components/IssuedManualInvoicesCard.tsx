import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Spinner } from "../../../components/ui/Spinner";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Select } from "../../../components/ui/Select";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { Download, History, Plus } from "lucide-react";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { SiigoInvoicesImport } from "./SiigoInvoicesImport";
import { BulkInvoiceEmailBar, type BulkEmailTarget } from "./BulkInvoiceEmailBar";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { emailManualInvoice, listIssuedManualInvoices, openManualInvoicePdf, resubmitManualInvoice, voidManualInvoice, type ManualInvoiceListRow } from "../api/manual-invoicing.api";
import { listCustomers } from "../../customers/api/customer.api";
import { invalidEmails, parseEmailList } from "../../../lib/email-list";

/** Factus/DIAN rechazan el nombre de un renglon con mas de 250 caracteres. */
const MAX_DESCRIPTION = 250;

const STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  ACCEPTED: { label: "Aceptada DIAN", tone: "success" },
  REJECTED: { label: "Rechazada", tone: "danger" },
};

type StatusFilter = "all" | "accepted" | "pending" | "voided" | "not-issued";

const STATUS_FILTER_LABEL: Record<StatusFilter, string> = {
  all: "Todas",
  accepted: "Aceptadas DIAN",
  pending: "Rechazadas o sin respuesta",
  voided: "Anuladas",
  "not-issued": "No emitidas a la DIAN",
};

/** Numero que se muestra: el de la DIAN o, en facturas traidas de Siigo, el de Siigo (FV-3-561). */
function numberOf(r: ManualInvoiceListRow): string {
  if (r.imported) return r.imported.number;
  return r.electronic?.fullNumber ?? "";
}

function statusKey(r: ManualInvoiceListRow): Exclude<StatusFilter, "all"> {
  if (r.voidNote) return "voided";
  if (r.imported) return r.imported.dianStatus === "NOT_SENT" ? "not-issued" : "accepted";
  if (!r.electronic) return "not-issued";
  return r.electronic.status === "ACCEPTED" ? "accepted" : "pending";
}

function statusText(r: ManualInvoiceListRow): string {
  if (r.voidNote) return `Anulada${r.voidNote.fullNumber ? ` (${r.voidNote.fullNumber})` : ""}`;
  if (r.imported) return r.imported.dianStatus === "NOT_SENT" ? "De Siigo, no enviada a la DIAN" : `De Siigo${r.imported.dianNumber ? ` (DIAN ${r.imported.dianNumber})` : ""}`;
  if (!r.electronic) return "No emitida a la DIAN";
  return STATUS_LABEL[r.electronic.status]?.label ?? r.electronic.status;
}

/**
 * Facturas emitidas desde «Factura electrónica», con su PDF y la opción de anularlas: nota crédito por
 * el total con el concepto DIAN 2 (POST /manual-invoices/:id/void, ver void-manual-invoice.use-case.ts).
 * Lista con el mismo diseño de Proveedores/Clientes: buscador, filtros como etiquetas y Excel.
 */
export function IssuedManualInvoicesCard({ onNew }: { onNew?: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["manual-invoices"], queryFn: listIssuedManualInvoices });
  const [voiding, setVoiding] = useState<ManualInvoiceListRow | null>(null);
  const canImportSiigo = useAuthStore((st) => st.hasPermission("accounting.manage"));
  const [importingSiigo, setImportingSiigo] = useState(false);
  const [reason, setReason] = useState("");

  const pdfMutation = useMutation({ mutationFn: openManualInvoicePdf });
  // Rechazada: se corrige el dato (del cliente en Clientes, o la descripcion aqui mismo) y se reenvia.
  const [fixing, setFixing] = useState<ManualInvoiceListRow | null>(null);
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const resubmitMutation = useMutation({
    mutationFn: ({ id, fixes }: { id: string; fixes: Array<{ from: string; to: string }> }) => resubmitManualInvoice(id, fixes),
    onSuccess: () => setFixing(null),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["manual-invoices"] }),
  });

  function startFixing(row: ManualInvoiceListRow) {
    setVoiding(null);
    setEmailing(null);
    setFixing(row);
    setDescriptions(Object.fromEntries(row.items.map((item) => [item.id, item.description])));
    resubmitMutation.reset();
  }

  const fixes = fixing
    ? fixing.items
        .filter((item) => (descriptions[item.id] ?? item.description).trim() !== item.description.trim())
        .map((item) => ({ from: item.description, to: (descriptions[item.id] ?? item.description).trim() }))
    : [];
  const tooLong = fixing ? fixing.items.some((item) => (descriptions[item.id] ?? item.description).trim().length > MAX_DESCRIPTION) : false;
  const voidMutation = useMutation({
    mutationFn: () => voidManualInvoice(voiding!.id, reason.trim()),
    onSuccess: () => {
      setVoiding(null);
      setReason("");
      queryClient.invalidateQueries({ queryKey: ["manual-invoices"] });
    },
  });

  // Reenvio por correo: se precarga con el correo principal del cliente y sus copias guardadas.
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: () => listCustomers() });
  const [emailing, setEmailing] = useState<ManualInvoiceListRow | null>(null);
  const [emailText, setEmailText] = useState("");
  const emailList = parseEmailList(emailText);
  const badEmails = invalidEmails(emailList);
  const emailMutation = useMutation({ mutationFn: () => emailManualInvoice(emailing!.id, emailList) });

  function startEmailing(row: ManualInvoiceListRow) {
    const customer = customers?.data.find((c) => c.id === row.customerId);
    setVoiding(null);
    setEmailing(row);
    setEmailText([customer?.email, ...(customer?.additionalEmails ?? [])].filter(Boolean).join(", "));
    emailMutation.reset();
  }

  const all = data?.data ?? [];
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [paymentFilter, setPaymentFilter] = useState<"all" | "CASH" | "CREDIT">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const customerOf = (r: ManualInvoiceListRow) => customers?.data.find((c) => c.id === r.customerId);

  // Envio masivo: solo facturas aceptadas por la DIAN, sin anular, de un cliente con correo.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const emailsOf = (r: ManualInvoiceListRow) => {
    const c = customerOf(r);
    return [c?.email, ...(c?.additionalEmails ?? [])].filter((e): e is string => !!e);
  };
  const canBulkEmail = (r: ManualInvoiceListRow) => r.electronic?.status === "ACCEPTED" && !r.voidNote && emailsOf(r).length > 0;
  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const term = search.trim().toLowerCase();
  const rows = all.filter((r) => {
    if (term) {
      const c = customerOf(r);
      const haystack = `${numberOf(r)} ${r.imported?.dianNumber ?? ""} ${c?.name ?? "consumidor final"} ${c?.documentNumber ?? ""}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    if (statusFilter !== "all" && statusKey(r) !== statusFilter) return false;
    if (paymentFilter !== "all" && r.paymentForm !== paymentFilter) return false;
    const day = r.issueDate.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  });
  const valid = all.filter((r) => statusKey(r) === "accepted");
  const needsAttention = all.filter((r) => statusKey(r) === "pending" || statusKey(r) === "not-issued").length;

  const activeFilters: ActiveFilter[] = [];
  if (statusFilter !== "all") activeFilters.push({ label: `Estado: ${STATUS_FILTER_LABEL[statusFilter]}`, onRemove: () => setStatusFilter("all") });
  if (paymentFilter !== "all") {
    activeFilters.push({ label: paymentFilter === "CASH" ? "Contado" : "Crédito", onRemove: () => setPaymentFilter("all") });
  }
  if (from) activeFilters.push({ label: `Desde ${from}`, onRemove: () => setFrom("") });
  if (to) activeFilters.push({ label: `Hasta ${to}`, onRemove: () => setTo("") });

  function exportInvoices() {
    const sheet: unknown[][] = [
      ["Número", "Fecha", "Cliente", "Documento", "Forma de pago", "Subtotal", "IVA", "Total", "Estado", "CUFE"],
      ...rows.map((r) => {
        const c = customerOf(r);
        return [
          numberOf(r),
          r.issueDate.slice(0, 10),
          c?.name ?? "Consumidor final",
          c ? `${c.documentType} ${c.documentNumber}` : "",
          r.paymentForm === "CREDIT" ? "Crédito" : "Contado",
          r.subtotal,
          r.taxTotal,
          r.total,
          statusText(r),
          r.cufe ?? "",
        ];
      }),
    ];
    return downloadWorkbook("facturas-emitidas.xlsx", "Facturas", sheet, [12, 11, 36, 16, 12, 15, 13, 15, 22, 40]);
  }

  return (
    <div>
      <PageHeader
        title="Facturas emitidas"
        subtitle={
          <>
            {valid.length} aceptadas por la DIAN por {formatCOP(valid.reduce((sum, r) => sum + r.total, 0))}
            {needsAttention > 0 && <span className="font-medium text-danger-700"> · {needsAttention} por revisar (rechazadas o sin emitir)</span>}
          </>
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportInvoices()} disabled={rows.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            {canImportSiigo && (
              <Button variant="secondary" onClick={() => setImportingSiigo((v) => !v)}>
                <History size={16} aria-hidden="true" />
                Importar de Siigo
              </Button>
            )}
            {onNew && (
              <Button onClick={onNew}>
                <Plus size={16} aria-hidden="true" />
                Nueva factura
              </Button>
            )}
          </>
        }
      />
      {importingSiigo && (
        <div className="mb-4">
          <SiigoInvoicesImport onClose={() => setImportingSiigo(false)} />
        </div>
      )}
    <Card noPadding>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Buscar por número, cliente o NIT…"
        activeFilters={activeFilters}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        filters={
          <>
            <label className="text-xs font-medium text-slate-700">
              Estado
              <Select className="mt-1" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
                {(Object.keys(STATUS_FILTER_LABEL) as StatusFilter[]).map((k) => (
                  <option key={k} value={k}>
                    {STATUS_FILTER_LABEL[k]}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-xs font-medium text-slate-700">
              Forma de pago
              <Select className="mt-1" value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value as typeof paymentFilter)}>
                <option value="all">Todas</option>
                <option value="CASH">Contado</option>
                <option value="CREDIT">Crédito</option>
              </Select>
            </label>
            <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        }
      />
      {isLoading && <Spinner />}
      {!isLoading && rows.length === 0 && (
        <p className="px-4 py-8 text-center text-sm text-slate-600">
          {all.length === 0 ? "Todavía no hay facturas." : "Ninguna factura coincide con la búsqueda."}
        </p>
      )}
      <BulkInvoiceEmailBar
        targets={all
          .filter((r) => selected.has(r.id) && canBulkEmail(r))
          .map((r): BulkEmailTarget => ({ id: r.id, number: numberOf(r) || r.id.slice(0, 8), customerName: customerOf(r)?.name ?? "", emails: emailsOf(r) }))}
        onClear={() => setSelected(new Set())}
      />
      {rows.length > 0 && (
        <Table>
          <TableHead>
            <tr>
              <Th className="w-8">
                <input
                  type="checkbox"
                  aria-label="Marcar todas las que se pueden enviar por correo"
                  checked={rows.some(canBulkEmail) && rows.filter(canBulkEmail).every((r) => selected.has(r.id))}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.filter(canBulkEmail).map((r) => r.id)) : new Set())}
                />
              </Th>
              <Th>Número</Th>
              <Th>Fecha</Th>
              <Th>Cliente</Th>
              <Th>Pago</Th>
              <Th className="text-right">Total</Th>
              <Th>Estado</Th>
              <Th className="text-right">Acciones</Th>
            </tr>
          </TableHead>
          <TableBody>
            {rows.map((r) => {
              const status = r.electronic ? (STATUS_LABEL[r.electronic.status] ?? { label: r.electronic.status, tone: "warning" as const }) : null;
              const c = customerOf(r);
              return (
                <TableRow key={r.id}>
                  <Td>
                    <input
                      type="checkbox"
                      aria-label={`Marcar ${numberOf(r) || "factura"} para enviar por correo`}
                      disabled={!canBulkEmail(r)}
                      title={canBulkEmail(r) ? undefined : "Solo facturas aceptadas por la DIAN, sin anular, de un cliente con correo"}
                      checked={selected.has(r.id)}
                      onChange={() => toggle(r.id)}
                    />
                  </Td>
                  <Td className="whitespace-nowrap font-medium text-slate-900">
                    {numberOf(r) || "—"}
                    {r.imported?.dianNumber && <div className="text-xs font-normal text-slate-600">DIAN {r.imported.dianNumber}</div>}
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums text-slate-600">{r.issueDate.slice(0, 10)}</Td>
                  <Td>
                    <div className="font-medium text-slate-900">{c?.name ?? "Consumidor final"}</div>
                    {c && (
                      <div className="text-xs text-slate-600">
                        {c.documentType} {c.documentNumber}
                      </div>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={r.paymentForm === "CREDIT" ? "warning" : "neutral"}>{r.paymentForm === "CREDIT" ? "Crédito" : "Contado"}</Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-right font-medium tabular-nums text-slate-900">
                    {formatCOP(r.total)}
                    {r.taxTotal > 0 && <div className="text-xs font-normal text-slate-600">IVA {formatCOP(r.taxTotal)}</div>}
                  </Td>
                  <Td>
                    {r.voidNote ? (
                      <Badge tone="neutral">
                        Anulada{r.voidNote.fullNumber ? ` (${r.voidNote.fullNumber}${r.voidNote.status && r.voidNote.status !== "ACCEPTED" ? `, ${r.voidNote.status}` : ""})` : ""}
                      </Badge>
                    ) : r.imported ? (
                      <>
                        <Badge tone={r.imported.dianStatus === "NOT_SENT" ? "warning" : "neutral"}>
                          {r.imported.dianStatus === "NOT_SENT" ? "No enviada a la DIAN" : "Importada de Siigo"}
                        </Badge>
                        {r.imported.sellerName && <p className="mt-1 text-xs text-slate-600">Vendedor: {r.imported.sellerName}</p>}
                      </>
                    ) : status ? (
                      <>
                        <Badge tone={status.tone}>{status.label}</Badge>
                        {r.electronic?.status === "REJECTED" && r.electronic.rejectionReason && (
                          <p className="mt-1 max-w-sm text-xs text-danger-700">Motivo: {r.electronic.rejectionReason}</p>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-danger-600">No emitida a la DIAN</span>
                    )}
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      {r.electronic && (
                        <Button size="sm" variant="secondary" onClick={() => pdfMutation.mutate(r.id)}>
                          PDF
                        </Button>
                      )}
                      {r.electronic && (r.electronic.status === "REJECTED" || r.electronic.status === "GENERATED") && !r.voidNote && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={resubmitMutation.isPending && resubmitMutation.variables?.id === r.id}
                          onClick={() => (r.electronic?.status === "REJECTED" ? startFixing(r) : resubmitMutation.mutate({ id: r.id, fixes: [] }))}
                        >
                          Reenviar
                        </Button>
                      )}
                      {r.electronic?.status === "ACCEPTED" && (
                        <Button size="sm" variant="secondary" onClick={() => startEmailing(r)}>
                          Correo
                        </Button>
                      )}
                      {!r.voidNote && r.electronic?.status === "ACCEPTED" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEmailing(null);
                            setVoiding(r);
                            setReason("");
                            voidMutation.reset();
                          }}
                        >
                          Anular
                        </Button>
                      )}
                    </div>
                  </Td>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {!isLoading && all.length > 0 && <ListFooter shown={rows.length} total={all.length} noun="facturas" />}
    </Card>

      <div className="max-w-5xl">
      {fixing && (
        <form
          className="mt-4 space-y-3 rounded-lg border border-warning-200 bg-warning-50 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!tooLong) resubmitMutation.mutate({ id: fixing.id, fixes });
          }}
        >
          <p className="text-sm text-slate-800">
            Corregir y reenviar la factura <strong>{fixing.electronic?.fullNumber}</strong> por {formatCOP(fixing.total)}.
            {fixing.electronic?.rejectionReason && <> Motivo del rechazo: <em>{fixing.electronic.rejectionReason}</em></>}
          </p>
          <p className="text-xs text-slate-600">
            Puede cambiar el texto de cada línea (máximo {MAX_DESCRIPTION} caracteres). Cantidades, precios y totales no cambian. Si el problema es
            del cliente (municipio, documento), corríjalo primero en Clientes y luego reenvíe.
          </p>
          {fixing.items.map((item, i) => {
            const value = descriptions[item.id] ?? item.description;
            const length = value.trim().length;
            return (
              <label key={item.id} className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">
                  Línea {i + 1} · {item.quantity} × {formatCOP(item.unitPrice)}
                </span>
                <textarea
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  rows={Math.min(6, Math.max(2, Math.ceil(value.length / 90)))}
                  value={value}
                  onChange={(e) => setDescriptions((prev) => ({ ...prev, [item.id]: e.target.value }))}
                />
                <span className={`text-xs ${length > MAX_DESCRIPTION ? "font-medium text-danger-600" : "text-slate-500"}`}>
                  {length} de {MAX_DESCRIPTION} caracteres{length > MAX_DESCRIPTION ? `: sobran ${length - MAX_DESCRIPTION}, acórtela` : ""}
                </span>
              </label>
            );
          })}
          <div className="flex gap-2">
            <Button type="submit" loading={resubmitMutation.isPending} disabled={tooLong}>
              Reenviar a la DIAN
            </Button>
            <Button type="button" variant="ghost" onClick={() => setFixing(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
      {resubmitMutation.isError && (
        <Alert tone="danger" className="mt-3">
          No se pudo reenviar: {(resubmitMutation.error as Error).message}
        </Alert>
      )}
      {voiding && (
        <form
          className="mt-4 max-w-xl space-y-3 rounded-lg border border-danger-200 bg-danger-50 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length >= 3) voidMutation.mutate();
          }}
        >
          <p className="text-sm text-slate-800">
            Anular la factura <strong>{voiding.electronic?.fullNumber}</strong> por {formatCOP(voiding.total)}. Se envía a la DIAN una nota crédito
            por el total (concepto «Anulación de factura electrónica») y se reversa la contabilidad. No se puede deshacer.
          </p>
          <Input label="Motivo" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ej. Factura emitida por error" required />
          {voidMutation.isError && <Alert tone="danger">{(voidMutation.error as Error).message}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" variant="danger" loading={voidMutation.isPending} disabled={reason.trim().length < 3}>
              Anular con nota crédito
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setVoiding(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
      {emailing && (
        <form
          className="mt-4 max-w-xl space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (emailList.length > 0 && badEmails.length === 0) emailMutation.mutate();
          }}
        >
          <p className="text-sm text-slate-800">
            Enviar la factura <strong>{emailing.electronic?.fullNumber}</strong> por {formatCOP(emailing.total)} (PDF y XML).
          </p>
          <Input
            label="Correos (separados por comas)"
            value={emailText}
            onChange={(e) => setEmailText(e.target.value)}
            placeholder="ej. pagaduria@cliente.co, contador@cliente.co"
          />
          {badEmails.length > 0 && <p className="text-xs text-danger-600">Revise: {badEmails.join(", ")}</p>}
          {emailMutation.isError && <Alert tone="danger">{(emailMutation.error as Error).message}</Alert>}
          {emailMutation.isSuccess && <Alert tone="success">Enviada a {emailMutation.data.sentTo.join(", ")}.</Alert>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={emailMutation.isPending} disabled={emailList.length === 0 || badEmails.length > 0}>
              Enviar
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEmailing(null)}>
              Cerrar
            </Button>
          </div>
        </form>
      )}
      {pdfMutation.isError && (
        <Alert tone="danger" className="mt-2">
          {(pdfMutation.error as Error).message}
        </Alert>
      )}
      </div>
    </div>
  );
}
