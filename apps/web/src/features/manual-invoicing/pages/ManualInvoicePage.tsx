import { useEffect, useState } from "react";
import { NitCheckDigitHint } from "../../../components/ui/NitCheckDigitHint";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { calculateTax, formatCOP, round2 } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { MunicipalitySelect } from "../../../components/ui/MunicipalitySelect";
import { getCompanyProfile } from "../../company/api/company.api";
import { listBranches } from "../../inventory/api/branch.api";
import { createCustomer, listCustomers } from "../../customers/api/customer.api";
import { createManualInvoice, listIssuedManualInvoices, openManualInvoicePdf, type ManualInvoiceRecord } from "../api/manual-invoicing.api";
import { IssuedManualInvoicesCard } from "../components/IssuedManualInvoicesCard";

interface LineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  /** Linea calculada por «Agregar AIU»: se reemplaza al volver a calcular. */
  aiu?: "AI" | "U";
}

type PaymentForm = "CASH" | "CREDIT";
type PaymentMethod = "TRANSFER" | "CASH" | "CARD";

/**
 * AIU (contratos de obra): el IVA va solo sobre la Utilidad. Las lineas de costo directo quedan sin IVA y
 * se agregan «Administración - Imprevistos x%» (sin IVA) y «Utilidad y%» (IVA 19 %), calculadas sobre el
 * costo directo y redondeadas al peso, igual que las facturas FE 559/560 de TecniNacional hechas en Siigo.
 */
function applyAiu(lines: LineItem[], aiPercent: number, utilityPercent: number): LineItem[] {
  const direct = lines.filter((l) => !l.aiu && l.description.trim()).map((l) => ({ ...l, taxPercent: 0 }));
  const base = round2(direct.reduce((sum, l) => sum + round2(l.unitPrice * l.quantity), 0));
  return [
    ...direct,
    { description: `Administración - Imprevistos ${aiPercent}%`, quantity: 1, unitPrice: Math.round((base * aiPercent) / 100), taxPercent: 0, aiu: "AI" },
    { description: `Utilidad ${utilityPercent}%`, quantity: 1, unitPrice: Math.round((base * utilityPercent) / 100), taxPercent: 19, aiu: "U" },
  ];
}

/** Valor del selector de cliente que abre el formulario para crearlo ahi mismo. */
const NEW_CUSTOMER = "__new__";
const EMPTY_NEW_CUSTOMER = { documentType: "CC", documentNumber: "", name: "", email: "", municipalityCode: "" };

const EMPTY_LINE: LineItem = { description: "", quantity: 1, unitPrice: 0, taxPercent: 19 };

function lineTotal(line: LineItem): number {
  const subtotal = round2(line.unitPrice * line.quantity);
  return round2(subtotal + calculateTax(subtotal, line.taxPercent));
}

export function ManualInvoicePage() {
  const { data: profile, isLoading: loadingProfile } = useQuery({ queryKey: ["company-profile"], queryFn: getCompanyProfile });
  const { data: branches } = useQuery({ queryKey: ["branches"], queryFn: listBranches, enabled: profile?.complete });
  const { data: customers } = useQuery({ queryKey: ["customers"], queryFn: () => listCustomers(), enabled: profile?.complete });

  const [branchId, setBranchId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [lines, setLines] = useState<LineItem[]>([{ ...EMPTY_LINE }]);
  const [invoice, setInvoice] = useState<ManualInvoiceRecord | null>(null);
  const [newCustomer, setNewCustomer] = useState({ ...EMPTY_NEW_CUSTOMER });
  const [paymentForm, setPaymentForm] = useState<PaymentForm>("CASH");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("TRANSFER");
  const [observation, setObservation] = useState("");
  const [observationTouched, setObservationTouched] = useState(false);
  const [showAiu, setShowAiu] = useState(false);
  const [aiPercent, setAiPercent] = useState(5);
  const [utilityPercent, setUtilityPercent] = useState(5);
  const queryClient = useQueryClient();
  // Mismo query que «Facturas emitidas»: de ahi se toma la observacion de la ultima factura.
  const { data: issued } = useQuery({ queryKey: ["manual-invoices"], queryFn: listIssuedManualInvoices, enabled: profile?.complete });
  const isNewCustomer = customerId === NEW_CUSTOMER;
  // La DIAN (via Factus) rechaza la factura a nombre de un cliente sin municipio.
  const selectedCustomer = customers?.data.find((c) => c.id === customerId);
  const customerMissingMunicipality = Boolean(selectedCustomer && !selectedCustomer.municipalityCode);

  // Con una sola sucursal no hay nada que elegir.
  useEffect(() => {
    if (!branchId && branches?.data.length === 1) setBranchId(branches.data[0]!.id);
  }, [branches, branchId]);

  // Observaciones recordadas: se precargan con las de la ultima factura que las tuvo (ej. «no aplicar ReteICA»).
  useEffect(() => {
    if (observationTouched) return;
    const last = issued?.data.find((r) => r.observation);
    if (last?.observation) setObservation(last.observation);
  }, [issued, observationTouched]);

  // A credito solo con cliente (queda en Cuentas por cobrar a su nombre).
  useEffect(() => {
    if (!customerId && paymentForm === "CREDIT") setPaymentForm("CASH");
  }, [customerId, paymentForm]);

  const subtotal = round2(lines.reduce((sum, l) => sum + round2(l.unitPrice * l.quantity), 0));
  const taxTotal = round2(lines.reduce((sum, l) => sum + calculateTax(round2(l.unitPrice * l.quantity), l.taxPercent), 0));
  const total = round2(subtotal + taxTotal);

  const createMutation = useMutation({
    mutationFn: async () => {
      // Cliente nuevo: se crea primero y la factura sale a su nombre.
      let buyerId = customerId || undefined;
      if (isNewCustomer) {
        const created = await createCustomer({
          documentType: newCustomer.documentType,
          documentNumber: newCustomer.documentNumber.replace(/[.\s]/g, ""),
          name: newCustomer.name.trim(),
          email: newCustomer.email.trim() || undefined,
          municipalityCode: newCustomer.municipalityCode,
        });
        queryClient.invalidateQueries({ queryKey: ["customers"] });
        buyerId = created.id;
      }
      return createManualInvoice({
        branchId,
        customerId: buyerId,
        paymentForm,
        paymentMethod: paymentForm === "CASH" ? paymentMethod : undefined,
        dueDate: paymentForm === "CREDIT" && dueDate ? dueDate : undefined,
        observation: observation.trim() || undefined,
        items: lines
          .filter((l) => l.description.trim())
          .map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxPercent: l.taxPercent })),
      });
    },
    onSuccess: (result) => {
      setInvoice(result);
      queryClient.invalidateQueries({ queryKey: ["manual-invoices"] });
      setLines([{ ...EMPTY_LINE }]);
      setCustomerId("");
      setDueDate("");
      setShowAiu(false);
      setNewCustomer({ ...EMPTY_NEW_CUSTOMER });
      // La observacion se deja: casi siempre es la misma en la siguiente factura.
    },
  });

  const pdfMutation = useMutation({ mutationFn: openManualInvoicePdf });

  function updateLine(index: number, patch: Partial<LineItem>) {
    setLines((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function addLine() {
    setLines((prev) => [...prev, { ...EMPTY_LINE }]);
  }

  function removeLine(index: number) {
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  if (loadingProfile) {
    return (
      <AppLayout>
        <Spinner />
      </AppLayout>
    );
  }

  if (!profile?.complete) {
    return (
      <AppLayout>
        <h1 className="mb-4 text-lg font-semibold text-slate-900">Factura electrónica</h1>
        <Alert tone="warning">
          Completa los <Link to="/company/profile" className="underline">datos fiscales de la empresa</Link> antes de
          crear tu primera factura electrónica.
        </Alert>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Factura electrónica</h1>
      <p className="mb-4 max-w-2xl text-sm text-slate-500">
        Crea una factura electrónica DIAN con líneas de descripción libre, sin pasar por el punto de
        venta ni el catálogo de inventario.
      </p>

      <Card title="Nueva factura" className="max-w-3xl">
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Sucursal" value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
            <option value="">Selecciona una sucursal</option>
            {branches?.data.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select label="Cliente (opcional)" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Consumidor final</option>
            <option value={NEW_CUSTOMER}>+ Nuevo cliente</option>
            {customers?.data.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          {isNewCustomer && (
            <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 sm:col-span-2 sm:grid-cols-2">
              <Select label="Tipo de documento" value={newCustomer.documentType} onChange={(e) => setNewCustomer({ ...newCustomer, documentType: e.target.value })}>
                <option value="CC">Cédula de ciudadanía</option>
                <option value="NIT">NIT</option>
                <option value="CE">Cédula de extranjería</option>
              </Select>
              <div>
                <Input
                  label={newCustomer.documentType === "NIT" ? "NIT (sin dígito de verificación)" : "Número de documento"}
                  value={newCustomer.documentNumber}
                  onChange={(e) => setNewCustomer({ ...newCustomer, documentNumber: e.target.value })}
                  required
                />
                <NitCheckDigitHint value={newCustomer.documentNumber} documentType={newCustomer.documentType} />
              </div>
              <Input label="Nombre o razón social" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} required />
              <Input label="Correo (opcional, le llega la factura)" type="email" value={newCustomer.email} onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })} />
              <div className="sm:col-span-2">
                <MunicipalitySelect
                  required
                  value={newCustomer.municipalityCode}
                  hint="La DIAN lo exige para facturar a nombre de un cliente."
                  onChange={(m) => setNewCustomer({ ...newCustomer, municipalityCode: m?.code ?? "" })}
                />
              </div>
            </div>
          )}
          {customerMissingMunicipality && (
            <Alert tone="warning" className="sm:col-span-2">
              Este cliente no tiene municipio y la DIAN rechaza la factura sin él. Complételo en{" "}
              <Link to="/customers" className="underline">Clientes</Link> o use «+ Nuevo cliente».
            </Alert>
          )}
          <Select label="Forma de pago" value={paymentForm} onChange={(e) => setPaymentForm(e.target.value as PaymentForm)}>
            <option value="CASH">Contado</option>
            <option value="CREDIT" disabled={!customerId}>
              Crédito{customerId ? "" : " (elija un cliente)"}
            </option>
          </Select>
          {paymentForm === "CASH" ? (
            <Select label="Medio de pago" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
              <option value="TRANSFER">Transferencia</option>
              <option value="CASH">Efectivo</option>
              <option value="CARD">Tarjeta</option>
            </Select>
          ) : (
            <Input label="Vence (opcional, 30 días si se deja vacío)" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          )}
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-sm font-medium text-slate-700">Observaciones (opcional, salen en la factura)</span>
            <textarea
              rows={2}
              maxLength={250}
              value={observation}
              onChange={(e) => {
                setObservationTouched(true);
                setObservation(e.target.value);
              }}
              placeholder="ej. Favor no aplicar retención de ICA, somos autorretenedores en Pereira"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            />
            <span className="mt-1 block text-xs text-slate-400">Se recuerda para la próxima factura. {observation.length}/250</span>
          </label>
        </div>
        <p className="text-xs text-slate-500">
          La factura se contabiliza (ingreso e IVA). A crédito queda en Cuentas por cobrar hasta que se abone; de contado
          se registra como pagada.
        </p>

        <div className="space-y-3">
          {lines.map((line, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[1fr_90px_120px_90px_110px_auto] sm:items-end">
              <div className="col-span-2 sm:col-span-1">
                <Input
                  label="Descripción"
                  placeholder="ej. Asesoría contable"
                  value={line.description}
                  onChange={(e) => updateLine(i, { description: e.target.value })}
                />
              </div>
              <Input
                label="Cantidad"
                type="number"
                min={0.01}
                step="any"
                value={line.quantity}
                onChange={(e) => updateLine(i, { quantity: Number(e.target.value) })}
              />
              <Input
                label="Valor unitario"
                type="number"
                min={0}
                step="any"
                value={line.unitPrice}
                onChange={(e) => updateLine(i, { unitPrice: Number(e.target.value) })}
              />
              <Input
                label="IVA %"
                type="number"
                min={0}
                max={100}
                step="any"
                value={line.taxPercent}
                onChange={(e) => updateLine(i, { taxPercent: Number(e.target.value) })}
              />
              <div>
                <span className="mb-1 block text-sm font-medium text-slate-700">Total línea</span>
                <span className="flex h-[38px] items-center text-sm text-slate-600">{formatCOP(lineTotal(line))}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="danger"
                className="col-span-2 sm:col-span-1"
                onClick={() => removeLine(i)}
                disabled={lines.length === 1}
              >
                Quitar línea
              </Button>
            </div>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={addLine}>
            Agregar línea
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setShowAiu((v) => !v)}>
            {lines.some((l) => l.aiu) ? "Recalcular AIU" : "Agregar AIU"}
          </Button>
        </div>

        {showAiu && (
          <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
            <p className="mb-2 text-xs text-slate-600">
              Contratos de obra: el IVA va solo sobre la Utilidad. Las líneas de obra quedan sin IVA y se agregan la
              Administración - Imprevistos (sin IVA) y la Utilidad (IVA 19 %), calculadas sobre el costo directo.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[150px_150px_auto] sm:items-end">
              <Input label="Adm. - Imprevistos %" type="number" min={0} max={100} step="any" value={aiPercent} onChange={(e) => setAiPercent(Number(e.target.value))} />
              <Input label="Utilidad %" type="number" min={0} max={100} step="any" value={utilityPercent} onChange={(e) => setUtilityPercent(Number(e.target.value))} />
              <Button
                type="button"
                size="sm"
                className="col-span-2 sm:col-span-1"
                disabled={!lines.some((l) => !l.aiu && l.description.trim() && l.unitPrice > 0)}
                onClick={() => {
                  setLines((prev) => applyAiu(prev, aiPercent, utilityPercent));
                  setShowAiu(false);
                }}
              >
                Calcular y agregar
              </Button>
            </div>
          </div>
        )}

        <div className="mt-4 space-y-1 text-right text-sm">
          <p>Subtotal: {formatCOP(subtotal)}</p>
          <p>IVA: {formatCOP(taxTotal)}</p>
          <p className="font-semibold">Total: {formatCOP(total)}</p>
        </div>

        <Button
          className="mt-4"
          loading={createMutation.isPending}
          disabled={
            !branchId ||
            lines.every((l) => !l.description.trim()) ||
            (paymentForm === "CREDIT" && !customerId) ||
            customerMissingMunicipality ||
            (isNewCustomer && (!newCustomer.documentNumber.trim() || !newCustomer.name.trim() || !newCustomer.municipalityCode))
          }
          onClick={() => createMutation.mutate()}
        >
          Crear factura
        </Button>

        {createMutation.isError && (
          <Alert tone="danger" className="mt-2">
            {(createMutation.error as Error).message}
          </Alert>
        )}

        {invoice && (
          <div className="mt-4">
            <Alert tone="success">Factura creada por {formatCOP(invoice.total)}.</Alert>
            <Button
              variant="secondary"
              className="mt-2"
              loading={pdfMutation.isPending}
              onClick={() => pdfMutation.mutate(invoice.id)}
            >
              Ver PDF
            </Button>
            {pdfMutation.isError && (
              <Alert tone="danger" className="mt-2">
                {(pdfMutation.error as Error).message}
              </Alert>
            )}
          </div>
        )}
      </Card>
      <IssuedManualInvoicesCard />
    </AppLayout>
  );
}
