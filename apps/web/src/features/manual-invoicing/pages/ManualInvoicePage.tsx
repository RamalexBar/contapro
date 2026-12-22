import { useEffect, useRef, useState } from "react";
import { NitCheckDigitHint } from "../../../components/ui/NitCheckDigitHint";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { calculateTax, formatCOP, round2, documentDay } from "@erp/shared-utils";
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
import { createCustomer, listCustomers, updateCustomerEmails } from "../../customers/api/customer.api";
import { getQuote, listQuotes } from "../../pos/api/notes.api";
import { getRemission, remissionLabel } from "../../remissions/api/remissions.api";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { invalidEmails, parseEmailList } from "../../../lib/email-list";
import { fileToBase64 } from "../../../lib/file-to-base64";
import {
  createManualInvoice,
  emailManualInvoice,
  extractQuote,
  listIssuedManualInvoices,
  openManualInvoicePdf,
  previewManualInvoicePdf,
  type CreatedManualInvoice,
} from "../api/manual-invoicing.api";
import { IssuedManualInvoicesCard } from "../components/IssuedManualInvoicesCard";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PartyCombobox } from "../../../components/ui/PartyCombobox";
import { Plus, Trash2 } from "lucide-react";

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

/** Factus/DIAN rechazan el nombre de un renglon con mas de 250 caracteres. */
const MAX_DESCRIPTION = 250;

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
  const [invoice, setInvoice] = useState<CreatedManualInvoice | null>(null);
  const [newCustomer, setNewCustomer] = useState({ ...EMPTY_NEW_CUSTOMER });
  const [paymentForm, setPaymentForm] = useState<PaymentForm>("CASH");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("TRANSFER");
  const [observation, setObservation] = useState("");
  const [observationTouched, setObservationTouched] = useState(false);
  const [showAiu, setShowAiu] = useState(false);
  const [aiPercent, setAiPercent] = useState(5);
  const [utilityPercent, setUtilityPercent] = useState(5);
  // Copias por correo (pagaduria, contador...): el correo principal del cliente la recibe de Factus.
  const [copyEmails, setCopyEmails] = useState("");
  const [rememberCopyEmails, setRememberCopyEmails] = useState(true);
  const [emailOutcome, setEmailOutcome] = useState<{ sentTo: string[] } | { error: string } | null>(null);
  // Cotizacion copiada: de donde vino y que avisos dejo la lectura con IA.
  const [quoteSource, setQuoteSource] = useState<{ label: string; warnings: string[] } | null>(null);
  const [selectedQuoteId, setSelectedQuoteId] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  // Lista primero (como en Siigo); "Facturar" desde una cotizacion abre directo el formulario.
  const [tab, setTab] = useState<"list" | "new">(searchParams.get("quoteId") || searchParams.get("remissionId") || searchParams.get("new") ? "new" : "list");
  // «Facturar» desde Remisiones: la factura se guarda con remissionId y la remision queda facturada.
  const [remissionId, setRemissionId] = useState<string | null>(null);
  // Tambien si ya se estaba en esta pantalla (la ruta no cambia, el componente no se vuelve a montar).
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setTab("new");
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const canManageCustomers = useAuthStore((s) => s.hasPermission("customer.manage"));
  const queryClient = useQueryClient();
  const { data: quotes } = useQuery({ queryKey: ["quotes"], queryFn: listQuotes, enabled: profile?.complete });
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

  /** Elige el cliente y precarga sus correos de copia. */
  function selectCustomer(id: string) {
    setCustomerId(id);
    const customer = customers?.data.find((c) => c.id === id);
    setCopyEmails(customer?.additionalEmails.join(", ") ?? "");
  }

  /** Reemplaza las lineas de la factura por las de una cotizacion. */
  function loadLines(items: LineItem[]) {
    setLines(items.length > 0 ? items : [{ ...EMPTY_LINE }]);
    setRemissionId(null);
    setShowAiu(false);
    setInvoice(null);
    setEmailOutcome(null);
  }

  const copyQuoteMutation = useMutation({
    mutationFn: getQuote,
    onSuccess: (quote) => {
      loadLines(
        quote.items.map((i) => ({
          description: i.productName,
          quantity: i.quantity,
          // El descuento de la cotizacion queda dentro del valor unitario.
          unitPrice: round2(i.unitPrice * (1 - i.discountPercent / 100)),
          taxPercent: i.taxPercent,
        }))
      );
      if (quote.customerId) selectCustomer(quote.customerId);
      setQuoteSource({ label: `Cotización de Contapro del ${documentDay(quote.createdAt)}${quote.customerName ? ` para ${quote.customerName}` : ""}`, warnings: [] });
    },
  });

  const copyRemissionMutation = useMutation({
    mutationFn: getRemission,
    onSuccess: (remission) => {
      loadLines(remission.items.map((i) => ({ description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, taxPercent: i.taxPercent })));
      selectCustomer(remission.customerId);
      setBranchId(remission.branchId);
      setRemissionId(remission.id);
      setQuoteSource({
        label: `Remisión ${remissionLabel(remission.number)} del ${remission.date.slice(0, 10)} para ${remission.customerName}`,
        warnings: ["Al guardar la factura, la remisión queda facturada. La mercancía ya salió del inventario con la remisión."],
      });
    },
  });

  useEffect(() => {
    const id = searchParams.get("remissionId");
    if (!id || !customers) return;
    setSearchParams({}, { replace: true });
    copyRemissionMutation.mutate(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, customers]);

  // «Facturar» desde Cotizaciones llega con ?quoteId=...: se copia una sola vez y se limpia la URL.
  useEffect(() => {
    const quoteId = searchParams.get("quoteId");
    if (!quoteId || !customers) return;
    setSearchParams({}, { replace: true });
    copyQuoteMutation.mutate(quoteId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, customers]);

  const extractMutation = useMutation({
    mutationFn: async (file: File) => extractQuote(await fileToBase64(file), file.type),
    onSuccess: ({ extracted, matchedCustomer }, file) => {
      loadLines(
        extracted.items
          .filter((i) => i.description.trim())
          .map((i) => ({ description: i.description, quantity: i.quantity ?? 1, unitPrice: i.unitPrice ?? 0, taxPercent: i.taxPercent ?? 19 }))
      );
      const warnings = [...extracted.warnings];
      if (matchedCustomer) {
        selectCustomer(matchedCustomer.id);
      } else if (extracted.customerDocument || extracted.customerName) {
        // Cliente que no existe en Contapro: se abre «+ Nuevo cliente» con lo que se leyo.
        setCustomerId(NEW_CUSTOMER);
        setCopyEmails("");
        setNewCustomer({
          ...EMPTY_NEW_CUSTOMER,
          documentType: extracted.customerDocument && extracted.customerDocument.length >= 9 ? "NIT" : "CC",
          documentNumber: extracted.customerDocument ?? "",
          name: extracted.customerName ?? "",
        });
        warnings.push("El cliente no está creado en Contapro: complete sus datos en «Nuevo cliente» (municipio y correo).");
      }
      if (extracted.observation) {
        setObservationTouched(true);
        setObservation(extracted.observation.slice(0, 250));
      }
      if (extracted.items.some((i) => i.taxPercent === null)) warnings.push("Algunas líneas no decían el IVA: quedaron en 19 %, revíselas.");
      setQuoteSource({ label: `Cotización leída de «${file.name}»${extracted.quoteNumber ? ` (N.º ${extracted.quoteNumber})` : ""}`, warnings });
    },
  });

  const copyEmailList = parseEmailList(copyEmails);
  const badCopyEmails = invalidEmails(copyEmailList);

  // A credito solo con cliente (queda en Cuentas por cobrar a su nombre).
  useEffect(() => {
    if (!customerId && paymentForm === "CREDIT") setPaymentForm("CASH");
  }, [customerId, paymentForm]);

  const subtotal = round2(lines.reduce((sum, l) => sum + round2(l.unitPrice * l.quantity), 0));
  const taxTotal = round2(lines.reduce((sum, l) => sum + calculateTax(round2(l.unitPrice * l.quantity), l.taxPercent), 0));
  const total = round2(subtotal + taxTotal);

  // Lo mismo que se envia al crear: la vista previa muestra exactamente lo que va a salir.
  function invoiceData() {
    return {
      paymentForm,
      paymentMethod: paymentForm === "CASH" ? paymentMethod : undefined,
      dueDate: paymentForm === "CREDIT" && dueDate ? dueDate : undefined,
      observation: observation.trim() || undefined,
      items: lines
        .filter((l) => l.description.trim())
        .map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, taxPercent: l.taxPercent })),
    };
  }

  const previewMutation = useMutation({
    mutationFn: () =>
      previewManualInvoicePdf({
        ...invoiceData(),
        branchId: branchId || undefined,
        customerId: isNewCustomer ? undefined : customerId || undefined,
        newCustomer:
          isNewCustomer && newCustomer.name.trim() && newCustomer.documentNumber.trim()
            ? { name: newCustomer.name.trim(), documentType: newCustomer.documentType, documentNumber: newCustomer.documentNumber.replace(/[.\s]/g, "") }
            : undefined,
      }),
  });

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
          additionalEmails: copyEmailList.length > 0 ? copyEmailList : undefined,
          municipalityCode: newCustomer.municipalityCode,
        });
        queryClient.invalidateQueries({ queryKey: ["customers"] });
        buyerId = created.id;
      } else if (selectedCustomer && rememberCopyEmails && canManageCustomers && copyEmailList.join(",") !== selectedCustomer.additionalEmails.join(",")) {
        // Recordar los correos de copia para la proxima factura a este cliente.
        await updateCustomerEmails(selectedCustomer.id, copyEmailList);
        queryClient.invalidateQueries({ queryKey: ["customers"] });
      }
      const created = await createManualInvoice({ ...invoiceData(), branchId, customerId: buyerId, remissionId: remissionId ?? undefined });
      // Las copias se envian despues: si fallan, la factura ya quedo emitida y se puede reenviar desde «Facturas emitidas».
      let outcome: { sentTo: string[] } | { error: string } | null = null;
      if (copyEmailList.length > 0 && created.electronic?.status === "ACCEPTED") {
        outcome = await emailManualInvoice(created.id, copyEmailList).catch((err: Error) => ({ error: err.message }));
      }
      return { created, outcome };
    },
    onSuccess: ({ created: result, outcome }) => {
      setInvoice(result);
      setEmailOutcome(outcome);
      setQuoteSource(null);
      if (remissionId) queryClient.invalidateQueries({ queryKey: ["remissions"] });
      setRemissionId(null);
      setCopyEmails("");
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

  const tooLongLine = lines.findIndex((l) => l.description.trim().length > MAX_DESCRIPTION);
  // Por qué no se puede crear todavía (antes el botón solo se veía gris, sin explicación).
  const createBlockReason = !branchId
    ? "Elija la sucursal."
    : lines.every((l) => !l.description.trim())
      ? "Agregue al menos una línea con descripción."
      : tooLongLine >= 0
        ? `La descripción de la línea ${tooLongLine + 1} pasa de ${MAX_DESCRIPTION} caracteres (límite de la DIAN): acórtela.`
      : paymentForm === "CREDIT" && !customerId
        ? "Una factura a crédito necesita un cliente."
        : customerMissingMunicipality
          ? "Al cliente le falta el municipio: complételo en Clientes."
          : badCopyEmails.length > 0
            ? `Revise los correos de copia: ${badCopyEmails.join(", ")}.`
            : isNewCustomer && (!newCustomer.documentNumber.trim() || !newCustomer.name.trim() || !newCustomer.municipalityCode)
              ? "Complete el documento, el nombre y el municipio del cliente nuevo."
              : null;

  // Tras crear, el resultado queda al final de un formulario largo: se lleva la vista hasta él.
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (invoice || createMutation.isError) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [invoice, createMutation.isError]);

  // Barra fija abajo (como Cancelar / Guardar / Enviar de Siigo): los botones siempre a la vista.
  const actionBar = (
    <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
      {/* pr-16: que la burbuja del chat (abajo a la derecha) no tape «Crear factura». */}
      <div className="flex flex-wrap items-center justify-end gap-2 pr-16">
        <span className="mr-auto text-xs text-slate-500">
          {previewMutation.isError ? <span className="text-danger-600">{(previewMutation.error as Error).message}</span> : createBlockReason}
        </span>
        <Button variant="ghost" onClick={() => setTab("list")}>
          Cancelar
        </Button>
        <Button variant="secondary" loading={previewMutation.isPending} disabled={lines.every((l) => !l.description.trim())} onClick={() => previewMutation.mutate()}>
          Vista previa
        </Button>
        <Button loading={createMutation.isPending} disabled={createBlockReason !== null} onClick={() => createMutation.mutate()}>
          Crear factura
        </Button>
      </div>
    </div>
  );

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
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Factura electrónica</h1>
      <ModuleTabs
        label="Factura electrónica"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "list", label: "Facturas emitidas" },
          { value: "new", label: "Nueva factura" },
        ]}
      />
      {tab === "list" && <IssuedManualInvoicesCard onNew={() => setTab("new")} />}
      {tab === "new" && (
      <>
      {/* Plegado por defecto: la factura queda arriba, como en Siigo; se abre solo si se copio algo. */}
      <details className="group mb-4 rounded-xl border border-slate-200 bg-white shadow-sm" open={Boolean(quoteSource) || undefined}>
        <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-brand-600 hover:text-brand-700">
          Copiar de una cotización o remisión (opcional)
        </summary>
        <div className="border-t border-slate-200 p-4">
        <p className="mb-3 text-sm text-slate-500">
          Para no volver a escribir todo: traiga las líneas y el cliente de una cotización. Después revise y pulse «Crear factura».
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Select label="Cotización hecha en Contapro" value={selectedQuoteId} onChange={(e) => setSelectedQuoteId(e.target.value)}>
              <option value="">Elija una cotización</option>
              {quotes?.data.map((q) => (
                <option key={q.id} value={q.id}>
                  {documentDay(q.createdAt)} · {formatCOP(q.total)}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="mt-2"
              disabled={!selectedQuoteId}
              loading={copyQuoteMutation.isPending}
              onClick={() => copyQuoteMutation.mutate(selectedQuoteId)}
            >
              Copiar a la factura
            </Button>
          </div>
          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Cotización en PDF o foto (desde el computador)</span>
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              disabled={extractMutation.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) extractMutation.mutate(file);
                e.target.value = "";
              }}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200"
            />
            <span className="mt-1 block text-xs text-slate-400">
              {extractMutation.isPending ? "Leyendo la cotización con IA, puede tardar unos segundos…" : "Contapro lee las líneas con IA. Revise los valores antes de facturar."}
            </span>
          </label>
        </div>
        {(copyQuoteMutation.isError || extractMutation.isError) && (
          <Alert tone="danger" className="mt-3">
            {((copyQuoteMutation.error ?? extractMutation.error) as Error).message}
          </Alert>
        )}
        {quoteSource && (
          <Alert tone="info" className="mt-3">
            <p>Copiado: {quoteSource.label}. Revise las líneas abajo.</p>
            {quoteSource.warnings.length > 0 && (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {quoteSource.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}
        </div>
      </details>

      <Card className="mb-4">
        {/* Encabezado tipo documento, como la hoja de factura de Siigo. */}
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-light text-brand-600">Nueva factura de venta</h2>
            <p className="mt-1 text-xs text-slate-500">Factura electrónica DIAN con líneas de descripción libre.</p>
          </div>
          <div className="text-right text-sm">
            <span className="block text-xs text-slate-500">Fecha de elaboración</span>
            <span className="font-medium text-slate-800">{new Date().toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric" })}</span>
          </div>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
          <Select label="Sucursal" value={branchId} onChange={(e) => setBranchId(e.target.value)} required>
            <option value="">Selecciona una sucursal</option>
            {branches?.data.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <div>
            <span className="mb-1 block text-sm font-medium text-slate-700">Cliente</span>
            <PartyCombobox
              ariaLabel="Cliente"
              parties={(customers?.data ?? []).filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.name, document: `${c.documentType} ${c.documentNumber}` }))}
              value={customerId}
              onChange={selectCustomer}
              special={[{ value: "", label: "Consumidor final" }, { value: NEW_CUSTOMER, label: "+ Nuevo cliente", create: true }]}
              emptyLabel="Consumidor final"
            />
          </div>
          {isNewCustomer && (
            <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 md:col-span-2 md:grid-cols-2">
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
              <div className="md:col-span-2">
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
            <Alert tone="warning" className="md:col-span-2">
              Este cliente no tiene municipio y la DIAN rechaza la factura sin él. Complételo en{" "}
              <Link to="/customers" className="underline">Clientes</Link> o use «+ Nuevo cliente».
            </Alert>
          )}
        </div>

        {/* Lineas como tabla, igual que la grilla de productos de Siigo. */}
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-100 text-left text-xs font-semibold text-slate-600">
              <tr>
                <th className="w-10 px-2 py-2 text-center">#</th>
                <th className="px-2 py-2">Descripción</th>
                <th className="w-24 px-2 py-2 text-right">Cant.</th>
                <th className="w-36 px-2 py-2 text-right">Valor unitario</th>
                <th className="w-20 px-2 py-2 text-right">IVA %</th>
                <th className="w-36 px-2 py-2 text-right">Valor total</th>
                <th className="w-10 px-2 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((line, i) => {
                const length = line.description.trim().length;
                return (
                  <tr key={i} className="align-top">
                    <td className="px-2 py-2 pt-4 text-center text-xs text-slate-400">{i + 1}</td>
                    <td className="px-2 py-2">
                      <Input aria-label={`Descripción línea ${i + 1}`} placeholder="ej. Asesoría contable" value={line.description} onChange={(e) => updateLine(i, { description: e.target.value })} />
                      {length > 200 && (
                        <p className={`mt-1 text-xs ${length > MAX_DESCRIPTION ? "text-danger-600" : "text-slate-500"}`}>
                          {length} de {MAX_DESCRIPTION} caracteres{length > MAX_DESCRIPTION ? ": la DIAN no acepta más, acórtela" : ""}
                        </p>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <Input aria-label={`Cantidad línea ${i + 1}`} className="text-right" type="number" min={0.01} step="any" value={line.quantity} onChange={(e) => updateLine(i, { quantity: Number(e.target.value) })} />
                    </td>
                    <td className="px-2 py-2">
                      <Input aria-label={`Valor unitario línea ${i + 1}`} className="text-right" type="number" min={0} step="any" value={line.unitPrice} onChange={(e) => updateLine(i, { unitPrice: Number(e.target.value) })} />
                    </td>
                    <td className="px-2 py-2">
                      <Input aria-label={`IVA línea ${i + 1}`} className="text-right" type="number" min={0} max={100} step="any" value={line.taxPercent} onChange={(e) => updateLine(i, { taxPercent: Number(e.target.value) })} />
                    </td>
                    <td className="px-2 py-2 pt-4 text-right font-medium text-slate-800">{formatCOP(lineTotal(line))}</td>
                    <td className="px-2 py-2 pt-3 text-center">
                      <button
                        type="button"
                        onClick={() => removeLine(i)}
                        disabled={lines.length === 1}
                        title="Quitar línea"
                        aria-label={`Quitar línea ${i + 1}`}
                        className="rounded p-1 text-danger-500 hover:bg-danger-50 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                      >
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          <button type="button" onClick={addLine} className="inline-flex items-center gap-1 font-medium text-brand-600 hover:underline">
            <Plus size={14} /> Agregar línea
          </button>
          <button type="button" onClick={() => setShowAiu((v) => !v)} className="font-medium text-brand-600 hover:underline">
            {lines.some((l) => l.aiu) ? "Recalcular AIU" : "Agregar AIU (contratos de obra)"}
          </button>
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

        {/* Abajo: forma de pago y observaciones a la izquierda, totales a la derecha (como Siigo). */}
        <div className="mt-6 grid grid-cols-1 gap-6 border-t border-slate-200 pt-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div>
              <h3 className="mb-2 text-base font-medium text-brand-600">Forma de pago</h3>
              <div className="mb-3 flex flex-wrap items-center gap-5 text-sm text-slate-700">
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="paymentForm" className="h-4 w-4" checked={paymentForm === "CASH"} onChange={() => setPaymentForm("CASH")} />
                  Contado
                </label>
                <label className={`inline-flex items-center gap-2 ${customerId ? "" : "text-slate-400"}`}>
                  <input type="radio" name="paymentForm" className="h-4 w-4" disabled={!customerId} checked={paymentForm === "CREDIT"} onChange={() => setPaymentForm("CREDIT")} />
                  Crédito{customerId ? "" : " (elija un cliente)"}
                </label>
              </div>
              <div className="max-w-xs">
                {paymentForm === "CASH" ? (
                  <Select label="Medio de pago" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}>
                    <option value="TRANSFER">Transferencia</option>
                    <option value="CASH">Efectivo</option>
                    <option value="CARD">Tarjeta</option>
                  </Select>
                ) : (
                  <Input label="Vence (opcional, 30 días si se deja vacío)" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                )}
              </div>
            </div>
            <label className="block">
              <span className="mb-1 block text-base font-medium text-brand-600">Observaciones</span>
              <textarea
                rows={3}
                maxLength={250}
                value={observation}
                onChange={(e) => {
                  setObservationTouched(true);
                  setObservation(e.target.value);
                }}
                placeholder="Comentarios para el cliente que salen en la factura, ej. «Favor consignar a la cuenta de ahorros N.º…»"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
              <span className="mt-1 block text-xs text-slate-400">Se recuerda para la próxima factura. {observation.length}/250</span>
            </label>
            {customerId && (
              <div>
                <Input
                  label="Enviar copia a otros correos (opcional)"
                  value={copyEmails}
                  onChange={(e) => setCopyEmails(e.target.value)}
                  placeholder="ej. pagaduria@cliente.co, contador@cliente.co"
                />
                <span className="mt-1 block text-xs text-slate-500">
                  Separe los correos con comas. Les llega el PDF y el XML de la factura.{" "}
                  {isNewCustomer
                    ? "El correo del cliente nuevo la recibe al emitirla."
                    : selectedCustomer?.email
                      ? `El correo principal (${selectedCustomer.email}) la recibe siempre.`
                      : "Este cliente no tiene correo principal."}
                </span>
                {badCopyEmails.length > 0 && <span className="mt-1 block text-xs text-danger-600">Revise: {badCopyEmails.join(", ")}</span>}
                {selectedCustomer && canManageCustomers && (
                  <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">
                    <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={rememberCopyEmails} onChange={(e) => setRememberCopyEmails(e.target.checked)} />
                    Recordar estos correos para las próximas facturas de este cliente
                  </label>
                )}
              </div>
            )}
          </div>

          <div className="self-start rounded-lg bg-slate-50 p-4 text-sm">
            <div className="flex justify-between py-1 text-slate-600">
              <span>Total bruto</span>
              <span>{formatCOP(subtotal)}</span>
            </div>
            <div className="flex justify-between py-1 text-slate-600">
              <span>IVA</span>
              <span>{formatCOP(taxTotal)}</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-3">
              <span className="text-base font-semibold text-slate-900">Total neto</span>
              <span className="text-2xl font-semibold text-slate-900">{formatCOP(total)}</span>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Se contabiliza sola (ingreso e IVA). A crédito queda en Cuentas por cobrar hasta que se abone; de contado se
              registra como pagada.
            </p>
          </div>
        </div>

        <div ref={resultRef} />
        {createMutation.isError && (
          <Alert tone="danger" className="mt-2">
            {(createMutation.error as Error).message}
          </Alert>
        )}

        {invoice && (
          <div className="mt-4">
            {invoice.electronic?.status === "ACCEPTED" ? (
              <Alert tone="success">
                Factura {invoice.electronic.fullNumber} por {formatCOP(invoice.total)} aceptada por la DIAN. El cliente la recibe en su correo principal.
              </Alert>
            ) : invoice.electronic ? (
              <Alert tone="warning">
                Factura {invoice.electronic.fullNumber} por {formatCOP(invoice.total)} creada, pero la DIAN todavía no la acepta (estado: {invoice.electronic.status}).
                Revise su estado en «Facturas emitidas» antes de enviarla.
              </Alert>
            ) : (
              <Alert tone="danger">
                La factura por {formatCOP(invoice.total)} quedó guardada, pero NO se emitió a la DIAN ni se le envió al cliente
                {invoice.electronicError ? `: ${invoice.electronicError}` : "."} Revise la configuración de facturación electrónica.
              </Alert>
            )}
            {emailOutcome && "sentTo" in emailOutcome && (
              <Alert tone="success" className="mt-2">
                Copia enviada a {emailOutcome.sentTo.join(", ")}.
              </Alert>
            )}
            {emailOutcome && "error" in emailOutcome && (
              <Alert tone="warning" className="mt-2">
                La factura quedó emitida, pero no se pudo enviar la copia por correo: {emailOutcome.error}. Puede reenviarla desde «Facturas emitidas».
              </Alert>
            )}
            <Button variant="ghost" className="mr-2 mt-2" onClick={() => setTab("list")}>
              Ver facturas emitidas
            </Button>
            {invoice.electronic && (
              <Button
                variant="secondary"
                className="mt-2"
                loading={pdfMutation.isPending}
                onClick={() => pdfMutation.mutate(invoice.id)}
              >
                Ver PDF
              </Button>
            )}
            {pdfMutation.isError && (
              <Alert tone="danger" className="mt-2">
                {(pdfMutation.error as Error).message}
              </Alert>
            )}
          </div>
        )}
      </Card>
      {actionBar}
      </>
      )}
    </AppLayout>
  );
}
