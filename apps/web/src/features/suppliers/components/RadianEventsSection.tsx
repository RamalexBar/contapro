import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP, documentDay } from "@erp/shared-utils";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Spinner } from "../../../components/ui/Spinner";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import {
  listPurchases,
  sendRadianEvent,
  setPurchaseCufe,
  type PurchaseRecord,
  type RadianEventCode,
  type RadianPersonInput,
  type SupplierRecord,
} from "../api/supplier.api";

const EVENT_LABEL: Record<RadianEventCode, string> = {
  "030": "Acuse de recibo",
  "032": "Recibo del bien o servicio",
  "033": "Aceptación expresa",
  "031": "Reclamo",
};

const CLAIM_CONCEPTS = [
  { code: "01", label: "Documento con inconsistencias" },
  { code: "02", label: "Mercancía no entregada totalmente" },
  { code: "03", label: "Mercancía no entregada parcialmente" },
  { code: "04", label: "Servicio no prestado" },
];

const DOCUMENT_TYPES = [
  { code: 13, label: "Cédula de ciudadanía" },
  { code: 22, label: "Cédula de extranjería" },
  { code: 31, label: "NIT" },
  { code: 41, label: "Pasaporte" },
  { code: 48, label: "PPT" },
];

const PERSON_KEY = "contapro.radian-person";
const EMPTY_PERSON: RadianPersonInput = { identificationDocumentCode: 13, identification: "", firstName: "", lastName: "", jobTitle: "", department: "" };

function loadPerson(): RadianPersonInput {
  try {
    return { ...EMPTY_PERSON, ...(JSON.parse(localStorage.getItem(PERSON_KEY) ?? "{}") as Partial<RadianPersonInput>) };
  } catch {
    return EMPTY_PERSON;
  }
}

/** Mismo orden que la DIAN: 030 -> 032 -> 033 o 031. */
function nextEvents(p: PurchaseRecord): RadianEventCode[] {
  const done = new Set((p.radianEvents ?? []).filter((e) => e.status === "ACCEPTED").map((e) => e.eventCode));
  if (done.has("033") || done.has("031")) return [];
  if (!done.has("030")) return ["030"];
  if (!done.has("032")) return ["032"];
  return ["033", "031"];
}

type EventFilter = "all" | "pending" | "accepted" | "claimed" | "no-cufe";

/**
 * «Registro de eventos» (como en Siigo): acuse de recibo, recibo del bien o servicio y aceptación expresa o reclamo de
 * las facturas electrónicas de los proveedores, enviados a la DIAN (RADIAN) por Factus.
 */
export function RadianEventsSection({ suppliers }: { suppliers: SupplierRecord[] }) {
  const queryClient = useQueryClient();
  const [confirmDialog, confirm] = useConfirm();
  const canManage = useAuthStore((s) => s.hasPermission("suppliers.manage"));
  const { data, isLoading } = useQuery({ queryKey: ["purchases"], queryFn: () => listPurchases() });
  const [person, setPerson] = useState<RadianPersonInput>(loadPerson);
  const [editingPerson, setEditingPerson] = useState(false);
  const [claiming, setClaiming] = useState<{ purchase: PurchaseRecord; concept: string } | null>(null);
  const [cufeFor, setCufeFor] = useState<{ id: string; value: string } | null>(null);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filter, setFilter] = useState<EventFilter>("all");
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const personReady = !!(person.identification && person.firstName && person.lastName && person.jobTitle && person.department);

  const sendMutation = useMutation({
    mutationFn: (v: { purchase: PurchaseRecord; eventCode: RadianEventCode; claimConceptCode?: string }) =>
      sendRadianEvent(v.purchase.id, { eventCode: v.eventCode, claimConceptCode: v.claimConceptCode, person }),
    onSuccess: (result, v) => {
      setMessage(
        result.status === "ACCEPTED"
          ? { tone: "success", text: `${EVENT_LABEL[v.eventCode]} de la factura ${v.purchase.invoiceNumber} aceptado por la DIAN.` }
          : { tone: "danger", text: `${EVENT_LABEL[v.eventCode]} de la factura ${v.purchase.invoiceNumber} rechazado: ${result.message ?? "sin motivo"}` }
      );
      setClaiming(null);
    },
    onError: (err) => setMessage({ tone: "danger", text: (err as Error).message }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["purchases"] }),
  });
  const cufeMutation = useMutation({
    mutationFn: (v: { id: string; value: string }) => setPurchaseCufe(v.id, v.value),
    onSuccess: () => {
      setCufeFor(null);
      return queryClient.invalidateQueries({ queryKey: ["purchases"] });
    },
  });

  async function send(purchase: PurchaseRecord, eventCode: RadianEventCode, claimConceptCode?: string) {
    if (!personReady) {
      setEditingPerson(true);
      setMessage({ tone: "danger", text: "Complete primero los datos de quien recibe la factura." });
      return;
    }
    const ok = await confirm({
      title: `¿Enviar «${EVENT_LABEL[eventCode]}» a la DIAN?`,
      message: `Factura ${purchase.invoiceNumber} de ${supplierName(purchase)} por ${formatCOP(purchase.total)}. Los eventos quedan registrados en la DIAN y no se pueden deshacer.${
        eventCode === "033" ? " Con la aceptación expresa la factura ya no admite reclamos ni notas." : ""
      }`,
      confirmLabel: "Enviar a la DIAN",
      tone: eventCode === "031" ? "danger" : undefined,
    });
    if (ok) sendMutation.mutate({ purchase, eventCode, claimConceptCode });
  }

  function savePerson() {
    localStorage.setItem(PERSON_KEY, JSON.stringify(person));
    setEditingPerson(false);
    setMessage(null);
  }

  const supplierOf = (p: PurchaseRecord) => suppliers.find((s) => s.id === p.supplierId);
  const supplierName = (p: PurchaseRecord) => supplierOf(p)?.name ?? "Proveedor";
  // Solo facturas de proveedores que facturan electrónicamente (las de documento soporte no tienen eventos).
  const invoices = (data?.data ?? []).filter((p) => p.status !== "CANCELLED" && (supplierOf(p)?.isObligatedToInvoice ?? true) && !p.supportDocument);
  const state = (p: PurchaseRecord): Exclude<EventFilter, "all"> => {
    if (!p.cufe) return "no-cufe";
    const done = new Set((p.radianEvents ?? []).filter((e) => e.status === "ACCEPTED").map((e) => e.eventCode));
    if (done.has("031")) return "claimed";
    if (done.has("033")) return "accepted";
    return "pending";
  };
  const term = search.trim().toLowerCase();
  const rows = invoices.filter((p) => {
    if (term && !`${p.invoiceNumber} ${supplierName(p)} ${supplierOf(p)?.nit ?? ""}`.toLowerCase().includes(term)) return false;
    return filter === "all" || state(p) === filter;
  });
  const FILTER_LABEL: Record<EventFilter, string> = {
    all: "Todas",
    pending: "Con eventos pendientes",
    accepted: "Aceptadas",
    claimed: "Reclamadas",
    "no-cufe": "Sin CUFE",
  };
  const activeFilters: ActiveFilter[] = filter === "all" ? [] : [{ label: FILTER_LABEL[filter], onRemove: () => setFilter("all") }];

  function eventCell(p: PurchaseRecord, code: RadianEventCode) {
    const events = (p.radianEvents ?? []).filter((e) => e.eventCode === code);
    const last = events[events.length - 1];
    if (!last) return <span className="text-xs text-slate-400">—</span>;
    return last.status === "ACCEPTED" ? (
      <Badge tone="success">Enviado</Badge>
    ) : (
      <div>
        <Badge tone="danger">Rechazado</Badge>
        {last.message && <p className="mt-1 max-w-[14rem] text-xs text-danger-700">{last.message}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {confirmDialog}
      <PageHeader
        title="Registro de eventos"
        subtitle={`${invoices.filter((p) => state(p) === "pending").length} facturas de proveedores con eventos pendientes (acuse de recibo, recibo del bien o servicio, aceptación)`}
        actions={
          canManage && (
            <Button variant="secondary" onClick={() => setEditingPerson((v) => !v)}>
              Datos de quien recibe
            </Button>
          )
        }
      />

      {(editingPerson || (canManage && !personReady)) && (
        <Card title="Datos de quien recibe la factura">
          <p className="mb-3 text-sm text-slate-600">
            La DIAN exige en cada evento los datos de la persona que recibe, acepta o reclama la factura. Se guardan en este
            navegador.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select
              label="Tipo de documento"
              value={String(person.identificationDocumentCode)}
              onChange={(e) => setPerson({ ...person, identificationDocumentCode: Number(e.target.value) })}
            >
              {DOCUMENT_TYPES.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.label}
                </option>
              ))}
            </Select>
            <Input label="Número de documento" value={person.identification} onChange={(e) => setPerson({ ...person, identification: e.target.value })} />
            {person.identificationDocumentCode === 31 && (
              <Input label="Dígito de verificación" maxLength={1} value={person.dv ?? ""} onChange={(e) => setPerson({ ...person, dv: e.target.value })} />
            )}
            <Input label="Nombres" value={person.firstName} onChange={(e) => setPerson({ ...person, firstName: e.target.value })} />
            <Input label="Apellidos" value={person.lastName} onChange={(e) => setPerson({ ...person, lastName: e.target.value })} />
            <Input label="Cargo" value={person.jobTitle} onChange={(e) => setPerson({ ...person, jobTitle: e.target.value })} />
            <Input label="Área o departamento" value={person.department} onChange={(e) => setPerson({ ...person, department: e.target.value })} />
          </div>
          <div className="mt-3">
            <Button onClick={savePerson} disabled={!personReady}>
              Guardar
            </Button>
          </div>
        </Card>
      )}

      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {claiming && (
        <Card title={`Reclamar la factura ${claiming.purchase.invoiceNumber}`}>
          <div className="flex flex-wrap items-end gap-3">
            <Select label="Concepto del reclamo" value={claiming.concept} onChange={(e) => setClaiming({ ...claiming, concept: e.target.value })}>
              {CLAIM_CONCEPTS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Button variant="danger" loading={sendMutation.isPending} onClick={() => void send(claiming.purchase, "031", claiming.concept)}>
              Enviar reclamo
            </Button>
            <Button variant="secondary" onClick={() => setClaiming(null)}>
              Cancelar
            </Button>
          </div>
        </Card>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por factura, proveedor o NIT…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <label className="text-xs font-medium text-slate-700">
              Estado
              <Select className="mt-1" value={filter} onChange={(e) => setFilter(e.target.value as EventFilter)}>
                {(Object.keys(FILTER_LABEL) as EventFilter[]).map((k) => (
                  <option key={k} value={k}>
                    {FILTER_LABEL[k]}
                  </option>
                ))}
              </Select>
            </label>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {invoices.length === 0 ? "Todavía no hay facturas de proveedores registradas." : "Ninguna factura coincide."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Proveedor</Th>
                <Th>Factura proveedor</Th>
                <Th>Fecha</Th>
                <Th className="text-right">Valor</Th>
                <Th>Acuse de recibo</Th>
                <Th>Recibo del bien o servicio</Th>
                <Th>Aceptación / reclamo</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {rows.map((p) => {
                const next = nextEvents(p);
                const busy = sendMutation.isPending && sendMutation.variables?.purchase.id === p.id;
                return (
                  <TableRow key={p.id}>
                    <Td>
                      <div className="font-medium text-slate-900">{supplierName(p)}</div>
                      <div className="text-xs text-slate-600">{supplierOf(p)?.nit}</div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {p.invoiceNumber}
                      {p.cufe && <div className="text-xs text-slate-500" title={p.cufe}>CUFE {p.cufe.slice(0, 10)}…</div>}
                    </Td>
                    <Td className="whitespace-nowrap tabular-nums text-slate-600">{documentDay(p.createdAt)}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{formatCOP(p.total)}</Td>
                    <Td>{eventCell(p, "030")}</Td>
                    <Td>{eventCell(p, "032")}</Td>
                    <Td>
                      {(p.radianEvents ?? []).some((e) => e.eventCode === "031") ? eventCell(p, "031") : eventCell(p, "033")}
                      {(p.radianEvents ?? []).some((e) => e.eventCode === "031" && e.status === "ACCEPTED") && (
                        <span className="block text-xs text-danger-700">Reclamada</span>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap justify-end gap-1">
                        {!p.cufe ? (
                          canManage &&
                          (cufeFor?.id === p.id ? (
                            <div className="flex items-center gap-1">
                              <Input
                                aria-label="CUFE"
                                placeholder="CUFE de la factura"
                                value={cufeFor.value}
                                onChange={(e) => setCufeFor({ id: p.id, value: e.target.value })}
                              />
                              <Button size="sm" loading={cufeMutation.isPending} onClick={() => cufeMutation.mutate(cufeFor)}>
                                Guardar
                              </Button>
                            </div>
                          ) : (
                            <Button size="sm" variant="secondary" onClick={() => setCufeFor({ id: p.id, value: "" })} title="El CUFE viene en el XML o en el PDF de la factura">
                              Agregar CUFE
                            </Button>
                          ))
                        ) : (
                          canManage &&
                          next.map((code) =>
                            code === "031" ? (
                              <Button key={code} size="sm" variant="ghost" onClick={() => setClaiming({ purchase: p, concept: "01" })}>
                                Reclamar
                              </Button>
                            ) : (
                              <Button key={code} size="sm" loading={busy} onClick={() => void send(p, code)}>
                                {code === "033" ? "Aceptar" : EVENT_LABEL[code]}
                              </Button>
                            )
                          )
                        )}
                      </div>
                      {cufeFor?.id === p.id && cufeMutation.isError && <p className="mt-1 text-right text-xs text-danger-700">{(cufeMutation.error as Error).message}</p>}
                    </Td>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {!isLoading && invoices.length > 0 && <ListFooter shown={rows.length} total={invoices.length} noun="facturas" />}
      </Card>
      <p className="text-xs text-slate-600">
        Si pasan 3 días hábiles después del recibo del bien o servicio sin aceptación ni reclamo, la factura queda aceptada
        tácitamente (la genera el proveedor). Los eventos se envían por Factus.
      </p>
    </div>
  );
}
