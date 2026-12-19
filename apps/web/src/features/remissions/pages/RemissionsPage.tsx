import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Printer, Trash2 } from "lucide-react";
import { calculateTax, formatCOP, round2 } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PageHeader } from "../../../components/ui/PageHeader";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Badge } from "../../../components/ui/Badge";
import { Spinner } from "../../../components/ui/Spinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { listCustomers } from "../../customers/api/customer.api";
import { listProducts } from "../../inventory/api/product.api";
import { listBranches } from "../../inventory/api/branch.api";
import { getCompanyProfile } from "../../company/api/company.api";
import { cancelRemission, createRemission, listRemissions, remissionLabel, type RemissionRecord, type RemissionStatus } from "../api/remissions.api";

const STATUS: Record<RemissionStatus, { label: string; tone: "warning" | "success" | "neutral" }> = {
  PENDING: { label: "Por facturar", tone: "warning" },
  INVOICED: { label: "Facturada", tone: "success" },
  CANCELLED: { label: "Anulada", tone: "neutral" },
};

interface Line {
  productId: string;
  description: string;
  quantity: string;
  unitPrice: string;
  taxPercent: string;
}
const EMPTY_LINE: Line = { productId: "", description: "", quantity: "1", unitPrice: "", taxPercent: "19" };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Remisiones (como en Siigo, Ventas -> Remisiones): la mercancia sale hoy con su documento y se
 * factura despues. Las lineas con producto descuentan el inventario; "Facturar" abre la factura
 * electronica llena con la remision.
 */
export function RemissionsPage() {
  const [tab, setTab] = useState<"list" | "new">("list");
  const canCreate = useAuthStore((s) => s.hasPermission("sale.create"));
  return (
    <AppLayout>
      <PageHeader title="Remisiones" subtitle="Entregas de mercancía al cliente que se facturan después" />
      <ModuleTabs
        label="Remisiones"
        value={tab}
        onChange={setTab}
        tabs={[{ value: "list", label: "Remisiones" }, ...(canCreate ? [{ value: "new" as const, label: "Nueva remisión" }] : [])]}
      />
      {tab === "list" ? <RemissionsList onNew={() => setTab("new")} canCreate={canCreate} /> : <NewRemissionForm onDone={() => setTab("list")} />}
    </AppLayout>
  );
}

function RemissionsList({ onNew, canCreate }: { onNew: () => void; canCreate: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmDialog, confirm] = useConfirm();
  const [filter, setFilter] = useState<RemissionStatus | "">("PENDING");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const canCancel = useAuthStore((s) => s.hasPermission("sale.cancel"));
  const { data, isLoading } = useQuery({ queryKey: ["remissions"], queryFn: listRemissions });
  const { data: company } = useQuery({ queryKey: ["company-profile"], queryFn: getCompanyProfile });

  const cancelMutation = useMutation({
    mutationFn: cancelRemission,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["remissions"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const rows = (data ?? []).filter(
    (r) =>
      (!filter || r.status === filter) &&
      (!search.trim() || `${remissionLabel(r.number)} ${r.customerName} ${r.customerDocument}`.toLowerCase().includes(search.trim().toLowerCase()))
  );

  async function cancel(r: RemissionRecord) {
    setError(null);
    const ok = await confirm({
      title: `¿Anular la remisión ${remissionLabel(r.number)}?`,
      message: `La mercancía vuelve al inventario y se reversa el costo de ventas. Esto no se puede deshacer.`,
      confirmLabel: "Anular remisión",
      tone: "danger",
    });
    if (ok) cancelMutation.mutate(r.id);
  }

  function print(r: RemissionRecord) {
    const w = window.open("", "_blank");
    if (!w) return;
    const lines = r.items
      .map((i) => `<tr><td>${esc(i.description)}</td><td class="n">${i.quantity}</td><td class="n">${formatCOP(i.unitPrice)}</td><td class="n">${i.taxPercent}%</td><td class="n">${formatCOP(i.total)}</td></tr>`)
      .join("");
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Remisión ${remissionLabel(r.number)}</title><style>
      body{font-family:Arial,sans-serif;font-size:12px;color:#111;margin:28px} h1{font-size:16px;margin:0} h2{font-size:14px;margin:12px 0 4px}
      table{width:100%;border-collapse:collapse;margin-top:12px} th,td{border-bottom:1px solid #ddd;padding:5px;text-align:left} .n{text-align:right}
      .tot td{font-weight:bold;border:none} .sign{display:flex;gap:40px;margin-top:60px} .sign div{flex:1;border-top:1px solid #111;padding-top:4px}
      p{margin:2px 0} .note{margin-top:10px;color:#555}
    </style></head><body>
      <h1>${esc(company?.legalName || company?.name || "")}</h1><p>NIT ${esc(company?.nit ?? "")}${company?.dv && !company.nit.includes("-") ? `-${esc(company.dv)}` : ""}</p>
      <h2>Remisión ${remissionLabel(r.number)}</h2>
      <p>Fecha: ${r.date.slice(0, 10)}</p><p>Cliente: ${esc(r.customerName)} — ${esc(r.customerDocument)}</p>
      <table><thead><tr><th>Descripción</th><th class="n">Cantidad</th><th class="n">Valor unitario</th><th class="n">IVA</th><th class="n">Total</th></tr></thead><tbody>${lines}</tbody>
      <tfoot><tr class="tot"><td colspan="4" class="n">Subtotal</td><td class="n">${formatCOP(r.subtotal)}</td></tr><tr class="tot"><td colspan="4" class="n">IVA</td><td class="n">${formatCOP(r.taxTotal)}</td></tr><tr class="tot"><td colspan="4" class="n">Total</td><td class="n">${formatCOP(r.total)}</td></tr></tfoot></table>
      ${r.observation ? `<p class="note">Observaciones: ${esc(r.observation)}</p>` : ""}
      <p class="note">Este documento no es una factura de venta.</p>
      <div class="sign"><div>Entregado por</div><div>Recibido por (nombre, cédula y firma)</div></div>
    </body></html>`);
    w.document.close();
    w.focus();
    w.print();
  }

  return (
    <Card noPadding>
      {confirmDialog}
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-200 p-4">
        <Input label="Buscar" placeholder="Número, cliente o NIT" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select label="Estado" value={filter} onChange={(e) => setFilter(e.target.value as RemissionStatus | "")}>
          <option value="PENDING">Por facturar</option>
          <option value="INVOICED">Facturadas</option>
          <option value="CANCELLED">Anuladas</option>
          <option value="">Todas</option>
        </Select>
        {canCreate && (
          <Button className="ml-auto" onClick={onNew}>
            <Plus size={16} aria-hidden="true" /> Nueva remisión
          </Button>
        )}
      </div>
      {error && (
        <div className="p-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState title="Sin remisiones" description="Las remisiones registran la mercancía entregada que todavía no se ha facturado." />
      ) : (
        <Table>
          <TableHead>
            <tr>
              <Th>Número</Th>
              <Th>Fecha</Th>
              <Th>Cliente</Th>
              <Th className="text-right">Valor</Th>
              <Th>Estado</Th>
              <Th className="text-right">Acciones</Th>
            </tr>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <Td className="font-medium">{remissionLabel(r.number)}</Td>
                <Td className="whitespace-nowrap">{r.date.slice(0, 10)}</Td>
                <Td>
                  {r.customerName}
                  <div className="text-xs text-slate-500">{r.customerDocument}</div>
                </Td>
                <Td className="text-right tabular-nums">{formatCOP(r.total)}</Td>
                <Td>
                  <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                </Td>
                <Td className="text-right">
                  <span className="inline-flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => print(r)}>
                      <Printer size={14} aria-hidden="true" /> Imprimir
                    </Button>
                    {r.status === "PENDING" && canCreate && (
                      <Button size="sm" onClick={() => navigate(`/manual-invoices?remissionId=${r.id}`)}>
                        Facturar
                      </Button>
                    )}
                    {r.status === "PENDING" && canCancel && (
                      <Button size="sm" variant="secondary" loading={cancelMutation.isPending && cancelMutation.variables === r.id} onClick={() => void cancel(r)}>
                        Anular
                      </Button>
                    )}
                  </span>
                </Td>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

function NewRemissionForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [confirmDialog, confirm] = useConfirm();
  const userBranchId = useAuthStore((s) => s.user?.branchId ?? "");
  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: listBranches });
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: () => listCustomers() });
  const { data: products } = useQuery({ queryKey: ["products"], queryFn: () => listProducts() });
  const [branchId, setBranchId] = useState(userBranchId);
  const [customerId, setCustomerId] = useState("");
  const [date, setDate] = useState(today());
  const [observation, setObservation] = useState("");
  const [lines, setLines] = useState<Line[]>([{ ...EMPTY_LINE }]);
  const [error, setError] = useState<string | null>(null);
  const effectiveBranch = branchId || branches?.data[0]?.id || "";

  const parsed = lines.map((l) => ({ ...l, q: Number(l.quantity), p: Number(l.unitPrice), t: Number(l.taxPercent) }));
  const totals = useMemo(() => {
    const subtotal = round2(parsed.reduce((s, l) => s + round2(l.q * l.p || 0), 0));
    const tax = round2(parsed.reduce((s, l) => s + calculateTax(round2(l.q * l.p || 0), l.t || 0), 0));
    return { subtotal, tax, total: round2(subtotal + tax) };
  }, [parsed]);

  const mutation = useMutation({
    mutationFn: createRemission,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["remissions"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      onDone();
    },
    onError: (err: Error) => setError(err.message),
  });

  function update(i: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  }

  function pickProduct(i: number, productId: string) {
    const p = products?.data.find((x) => x.id === productId);
    update(i, p ? { productId, description: p.name, unitPrice: String(p.currentPrice), taxPercent: String(p.taxRate) } : { productId: "" });
  }

  async function submit() {
    setError(null);
    if (!customerId) return setError("Elija el cliente");
    if (!effectiveBranch) return setError("Elija la sucursal");
    const items = parsed.filter((l) => l.description.trim() || l.productId);
    if (!items.length) return setError("Agregue al menos una línea");
    if (items.some((l) => !(l.q > 0) || !(l.p >= 0) || !l.description.trim())) return setError("Revise las líneas: descripción, cantidad mayor a cero y valor");
    const customer = customers?.data.find((c) => c.id === customerId);
    const ok = await confirm({
      title: "¿Crear la remisión?",
      message: `${customer?.name ?? "Cliente"} por ${formatCOP(totals.total)}. Las líneas con producto salen del inventario de esta sucursal.`,
      confirmLabel: "Crear remisión",
    });
    if (!ok) return;
    mutation.mutate({
      branchId: effectiveBranch,
      customerId,
      date,
      observation: observation.trim() || undefined,
      items: items.map((l) => ({ productId: l.productId || null, description: l.description.trim(), quantity: l.q, unitPrice: l.p, taxPercent: l.t || 0 })),
    });
  }

  return (
    <Card>
      {confirmDialog}
      <div className="grid gap-3 md:grid-cols-3">
        <Select label="Cliente" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          <option value="">Seleccione…</option>
          {customers?.data.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} — {c.documentNumber}
            </option>
          ))}
        </Select>
        <Input label="Fecha" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        {(branches?.data.length ?? 0) > 1 && (
          <Select label="Sucursal (sale la mercancía)" value={effectiveBranch} onChange={(e) => setBranchId(e.target.value)}>
            {branches?.data.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase text-slate-500">
              <th className="py-2 pr-2">Producto del inventario</th>
              <th className="py-2 pr-2">Descripción</th>
              <th className="w-24 py-2 pr-2">Cantidad</th>
              <th className="w-32 py-2 pr-2">Valor unitario</th>
              <th className="w-20 py-2 pr-2">IVA %</th>
              <th className="w-32 py-2 pr-2 text-right">Total</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const q = Number(l.quantity);
              const p = Number(l.unitPrice);
              const sub = round2(q * p || 0);
              return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2">
                    <Select aria-label="Producto" value={l.productId} onChange={(e) => pickProduct(i, e.target.value)}>
                      <option value="">Línea libre (sin inventario)</option>
                      {products?.data
                        .filter((x) => x.isActive)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.sku} — {x.name}
                          </option>
                        ))}
                    </Select>
                  </td>
                  <td className="py-1 pr-2">
                    <Input aria-label="Descripción" value={l.description} maxLength={250} onChange={(e) => update(i, { description: e.target.value })} />
                  </td>
                  <td className="py-1 pr-2">
                    <Input aria-label="Cantidad" type="number" min={0} step="any" value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} />
                  </td>
                  <td className="py-1 pr-2">
                    <Input aria-label="Valor unitario" type="number" min={0} step="0.01" value={l.unitPrice} onChange={(e) => update(i, { unitPrice: e.target.value })} />
                  </td>
                  <td className="py-1 pr-2">
                    <Input aria-label="IVA" type="number" min={0} max={100} value={l.taxPercent} onChange={(e) => update(i, { taxPercent: e.target.value })} />
                  </td>
                  <td className="py-2 pr-2 text-right tabular-nums">{formatCOP(round2(sub + calculateTax(sub, Number(l.taxPercent) || 0)))}</td>
                  <td className="py-1">
                    {lines.length > 1 && (
                      <Button size="sm" variant="ghost" aria-label="Quitar línea" onClick={() => setLines((prev) => prev.filter((_, n) => n !== i))}>
                        <Trash2 size={14} aria-hidden="true" />
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button className="mt-2" size="sm" variant="secondary" onClick={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}>
        <Plus size={14} aria-hidden="true" /> Agregar línea
      </Button>

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_auto]">
        <Input label="Observaciones (opcional)" value={observation} maxLength={250} onChange={(e) => setObservation(e.target.value)} />
        <div className="text-right text-sm">
          <div>Subtotal: <span className="tabular-nums">{formatCOP(totals.subtotal)}</span></div>
          <div>IVA: <span className="tabular-nums">{formatCOP(totals.tax)}</span></div>
          <div className="text-base font-semibold">Total: <span className="tabular-nums">{formatCOP(totals.total)}</span></div>
        </div>
      </div>

      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancelar
        </Button>
        <Button loading={mutation.isPending} onClick={() => void submit()}>
          Crear remisión
        </Button>
      </div>
    </Card>
  );
}
