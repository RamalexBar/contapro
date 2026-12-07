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
import { emailManualInvoice, listIssuedManualInvoices, openManualInvoicePdf, resubmitManualInvoice, voidManualInvoice, type ManualInvoiceListRow } from "../api/manual-invoicing.api";
import { listCustomers } from "../../customers/api/customer.api";
import { invalidEmails, parseEmailList } from "../../../lib/email-list";

const STATUS_LABEL: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  ACCEPTED: { label: "Aceptada DIAN", tone: "success" },
  REJECTED: { label: "Rechazada", tone: "danger" },
};

/**
 * Facturas emitidas desde «Factura electrónica», con su PDF y la opción de anularlas: nota crédito por
 * el total con el concepto DIAN 2 (POST /manual-invoices/:id/void, ver void-manual-invoice.use-case.ts).
 */
export function IssuedManualInvoicesCard() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["manual-invoices"], queryFn: listIssuedManualInvoices });
  const [voiding, setVoiding] = useState<ManualInvoiceListRow | null>(null);
  const [reason, setReason] = useState("");

  const pdfMutation = useMutation({ mutationFn: openManualInvoicePdf });
  // Rechazada: se corrige el dato (casi siempre del cliente, en Clientes) y se reenvia desde aqui.
  const resubmitMutation = useMutation({
    mutationFn: resubmitManualInvoice,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["manual-invoices"] }),
  });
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

  const rows = data?.data ?? [];

  return (
    <Card title="Facturas emitidas" className="mt-6 max-w-5xl">
      {isLoading && <Spinner />}
      {!isLoading && rows.length === 0 && <p className="text-sm text-slate-500">Todavía no hay facturas.</p>}
      {rows.length > 0 && (
        <Table>
          <TableHead>
            <tr>
              <Th>Número</Th>
              <Th>Fecha</Th>
              <Th>Total</Th>
              <Th>Estado</Th>
              <Th></Th>
            </tr>
          </TableHead>
          <TableBody>
            {rows.map((r) => {
              const status = r.electronic ? (STATUS_LABEL[r.electronic.status] ?? { label: r.electronic.status, tone: "warning" as const }) : null;
              return (
                <TableRow key={r.id}>
                  <Td>{r.electronic?.fullNumber ?? "—"}</Td>
                  <Td>{r.issueDate.slice(0, 10)}</Td>
                  <Td>{formatCOP(r.total)}</Td>
                  <Td>
                    {r.voidNote ? (
                      <Badge tone="neutral">
                        Anulada{r.voidNote.fullNumber ? ` (${r.voidNote.fullNumber}${r.voidNote.status && r.voidNote.status !== "ACCEPTED" ? `, ${r.voidNote.status}` : ""})` : ""}
                      </Badge>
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
                          loading={resubmitMutation.isPending && resubmitMutation.variables === r.id}
                          onClick={() => resubmitMutation.mutate(r.id)}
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
    </Card>
  );
}
