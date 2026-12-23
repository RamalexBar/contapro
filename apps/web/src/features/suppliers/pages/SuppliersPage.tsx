import { PaymentHistoryCard } from "../../../components/ui/PaymentHistoryCard";
import { RadianEventsSection } from "../components/RadianEventsSection";
import { PendingSupportsSection } from "../components/PendingSupportsSection";
import { SiigoPurchasesImport } from "../components/SiigoPurchasesImport";
import { DianReceivedSection } from "../components/DianReceivedSection";
import { usePendingSupportFromUrl } from "../hooks/usePendingSupportFromUrl";
import { NitCheckDigitHint } from "../../../components/ui/NitCheckDigitHint";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { calculateTax, formatCOP, formatCurrency, round2, documentDay } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { BankAccountSelect } from "../../../components/ui/BankAccountSelect";
import { Select } from "../../../components/ui/Select";
import { SupplierImportCard } from "../components/SupplierImportCard";
import {
  EMPTY_EXPENSE_LINE,
  ExpenseLinesEditor,
  expenseLineProblem,
  expenseLinesTotal,
  expenseLineWithholdingBases,
  type ExpenseLine,
} from "../components/ExpenseLinesEditor";
import { MunicipalitySelect } from "../../../components/ui/MunicipalitySelect";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { Download, FileSearch, Plus, ScanLine, Trash2, Upload } from "lucide-react";
import { PartyCombobox } from "../../../components/ui/PartyCombobox";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { ThirdPartyStatementDrawer } from "../../accounting/components/ThirdPartyStatementDrawer";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { listAccounts, listWithholdingConcepts, previewPurchaseWithholding } from "../../accounting/api/accounting.api";
import { AccountCombobox } from "../../accounting/components/AccountCombobox";
import { getCompanyProfile } from "../../company/api/company.api";
import { listEmployees, type EmployeeRecord } from "../../employees/api/employee.api";
import { PurchaseEntryPreviewCard } from "../components/PurchaseEntryPreviewCard";
import {
  cancelPurchase,
  createPurchase,
  createSupplier,
  updateSupplier,
  extractPurchaseInvoice,
  listAccountsPayable,
  listPurchases,
  listSuppliers,
  openSupportDocumentPdf,
  resubmitSupportDocument,
  printSupplierPaymentPdf,
  listSupplierPayments,
  registerSupplierPayment,
  previewPurchaseEntry,
  type CreatePurchaseInput,
  type PurchaseEntryPreview,
  type ExtractPurchaseInvoiceResult,
  type DianReceivedRow,
  type PurchaseRecord,
  type AccountPayableRecord,
  type PurchaseWithholdingInput,
  type SupplierRecord,
} from "../api/supplier.api";
import {
  PurchaseItemsEditor,
  lineProblem,
  linesFromExtraction,
  linesMatchSubtotal,
  linesToItems,
  type PurchaseLine,
} from "../components/PurchaseItemsEditor";

const ACCEPTED_INVOICE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf", "application/xml", "application/zip"];

/** Tipo del archivo de factura: los navegadores a veces mandan "text/xml", "application/x-zip-compressed"
 * o nada para XML/ZIP, asi que se decide tambien por la extension. */
function invoiceFileType(file: File): string {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xml") || file.type === "text/xml") return "application/xml";
  if (name.endsWith(".zip") || file.type === "application/x-zip-compressed") return "application/zip";
  return file.type;
}

const PURCHASE_STATUS_LABEL: Record<string, string> = { REGISTERED: "Registrada", CANCELLED: "Anulada" };

const ACCOUNT_PAYABLE_STATUS_LABEL: Record<string, string> = {
  PENDING: "Pendiente",
  PARTIAL: "Abono parcial",
  PAID: "Pagada",
  OVERDUE: "Vencida",
  CANCELLED: "Anulada",
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // FileReader.readAsDataURL da "data:<mime>;base64,<datos>" -- la API solo quiere <datos>.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
}

/** Valor del selector de proveedor para crear uno rapido (no obligado a facturar) en la misma compra. */
const QUICK_SUPPLIER = "__nuevo__";
// Empleado ya creado que todavia no es proveedor (ej. le arrienda el vehiculo a la empresa): se elige
// en el buscador de proveedores y se crea como proveedor con sus datos al registrar la compra.
const EMPLOYEE_PREFIX = "empleado:";

function employeeFullName(e: EmployeeRecord): string {
  return [e.firstName, e.middleName, e.lastName, e.secondLastName].filter(Boolean).join(" ");
}
const EMPTY_QUICK_SUPPLIER = { name: "", nit: "", phone: "", municipalityCode: "", incomeTaxDeclarant: false, simpleTaxRegime: false };

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Régimen simple / autorretenedor / gran contribuyente, o "Ordinario". */
function taxStatusLabel(s: Pick<SupplierRecord, "simpleTaxRegime" | "selfWithholder" | "largeTaxpayer">): string {
  const labels = [
    s.simpleTaxRegime ? "Régimen simple" : null,
    s.selfWithholder ? "Autorretenedor" : null,
    s.largeTaxpayer ? "Gran contribuyente" : null,
  ].filter(Boolean);
  return labels.length > 0 ? labels.join(", ") : "Ordinario";
}

function SuppliersSection() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers() });
  const emptyForm = {
    name: "",
    nit: "",
    contactName: "",
    phone: "",
    email: "",
    address: "",
    isObligatedToInvoice: true,
    incomeTaxDeclarant: true,
    simpleTaxRegime: false,
    selfWithholder: false,
    largeTaxpayer: false,
    documentType: "NIT",
    municipalityCode: "",
  };
  const [form, setForm] = useState(emptyForm);
  // Proveedor que se esta editando (null = crear uno nuevo).
  const [editingId, setEditingId] = useState<string | null>(null);
  // El formulario y el importador se abren con sus botones del encabezado (antes siempre visibles
  // encima de la lista).
  // "+ Crear > Proveedor" llega con ?new=1: el formulario arranca abierto.
  const [searchParams, setSearchParams] = useSearchParams();
  const [showForm, setShowForm] = useState(searchParams.get("new") === "1");
  // Tambien si ya se estaba en esta pantalla (la ruta no cambia, el componente no se vuelve a montar).
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowForm(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [showImport, setShowImport] = useState(false);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<SupplierTypeFilter>("all");
  const [onlyWithoutMunicipality, setOnlyWithoutMunicipality] = useState(false);
  const [statementFor, setStatementFor] = useState<SupplierRecord | null>(null);

  const createMutation = useMutation({
    mutationFn: () => {
      const input = {
        ...form,
        contactName: form.contactName || undefined,
        phone: form.phone || undefined,
        email: form.email || undefined,
        address: form.address || undefined,
        municipalityCode: form.municipalityCode || undefined,
      };
      return editingId ? updateSupplier(editingId, input) : createSupplier(input);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      setForm(emptyForm);
      setEditingId(null);
      setShowForm(false);
    },
  });

  function startEdit(s: SupplierRecord) {
    createMutation.reset();
    setEditingId(s.id);
    setForm({
      name: s.name,
      nit: s.nit,
      contactName: s.contactName ?? "",
      phone: s.phone ?? "",
      email: s.email ?? "",
      address: s.address ?? "",
      isObligatedToInvoice: s.isObligatedToInvoice,
      incomeTaxDeclarant: s.incomeTaxDeclarant,
      simpleTaxRegime: s.simpleTaxRegime,
      selfWithholder: s.selfWithholder,
      largeTaxpayer: s.largeTaxpayer,
      documentType: s.documentType,
      municipalityCode: s.municipalityCode ?? "",
    });
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const supplierBlockReason = !form.nit.trim() ? "Escriba el número de identificación." : !form.name.trim() ? "Escriba el nombre." : null;

  function closeForm() {
    setEditingId(null);
    setForm(emptyForm);
    setShowForm(false);
  }

  const all = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = all.filter((s) => {
    if (term && !s.name.toLowerCase().includes(term) && !s.nit.includes(term)) return false;
    if (typeFilter === "invoice" && !s.isObligatedToInvoice) return false;
    if (typeFilter === "support" && s.isObligatedToInvoice) return false;
    if (onlyWithoutMunicipality && s.municipalityCode) return false;
    return true;
  });
  const supportCount = all.filter((s) => !s.isObligatedToInvoice).length;
  const activeFilters: ActiveFilter[] = [];
  if (typeFilter !== "all") {
    activeFilters.push({
      label: `Tipo: ${typeFilter === "invoice" ? "Factura electrónica" : "Documento soporte"}`,
      onRemove: () => setTypeFilter("all"),
    });
  }
  if (onlyWithoutMunicipality) activeFilters.push({ label: "Sin municipio", onRemove: () => setOnlyWithoutMunicipality(false) });

  function exportSuppliers() {
    const rows: unknown[][] = [
      ["NIT / Documento", "Tipo doc.", "Nombre", "Contacto", "Teléfono", "Correo", "Dirección", "Municipio (DANE)", "Obligado a facturar", "Declarante", "Calidad tributaria"],
      ...filtered.map((s) => [
        s.nit,
        s.documentType,
        s.name,
        s.contactName ?? "",
        s.phone ?? "",
        s.email ?? "",
        s.address ?? "",
        s.municipalityCode ?? "",
        s.isObligatedToInvoice ? "Sí" : "No",
        s.incomeTaxDeclarant ? "Sí" : "No",
        taxStatusLabel(s),
      ]),
    ];
    return downloadWorkbook("proveedores.xlsx", "Proveedores", rows, [16, 8, 38, 24, 14, 28, 30, 14, 12, 10, 22]);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Proveedores"
        subtitle={`${all.length} proveedores · ${supportCount} sin obligación de facturar (se les hace documento soporte)`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportSuppliers()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            <Button variant="secondary" onClick={() => setShowImport((v) => !v)}>
              <Upload size={16} aria-hidden="true" />
              Importar
            </Button>
            <Button
              onClick={() => {
                createMutation.reset();
                setEditingId(null);
                setForm(emptyForm);
                setShowForm(true);
              }}
            >
              <Plus size={16} aria-hidden="true" />
              Nuevo proveedor
            </Button>
          </>
        }
      />
      {showImport && data && <SupplierImportCard existing={data.data} />}
      {showForm && (
        // Presentacion como el «Crear un tercero» de Siigo (igual que Nuevo cliente).
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Card>
            <div className="mb-5 border-b border-slate-200 pb-4">
              <h2 className="text-2xl font-light text-brand-600">{editingId ? "Editar proveedor" : "Nuevo proveedor"}</h2>
              <p className="mt-1 text-xs text-slate-500">
                Los campos marcados con <span className="text-danger-600">*</span> son obligatorios.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Datos básicos</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select label="Tipo de identificación *" value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>
                    <option value="NIT">NIT</option>
                    <option value="CC">Cédula de ciudadanía</option>
                    <option value="CE">Cédula de extranjería</option>
                  </Select>
                  <div>
                    <Input
                      label={form.documentType === "NIT" ? "NIT (sin dígito de verificación) *" : "Número de identificación *"}
                      inputMode="numeric"
                      value={form.nit}
                      onChange={(e) => setForm({ ...form, nit: e.target.value })}
                      required
                    />
                    <NitCheckDigitHint value={form.nit} documentType={form.documentType} />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      label={form.documentType === "NIT" ? "Razón social *" : "Nombres y apellidos *"}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      required
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <MunicipalitySelect value={form.municipalityCode} onChange={(m) => setForm({ ...form, municipalityCode: m?.code ?? "" })} />
                  </div>
                  <Input label="Dirección" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  <Input label="Teléfono o celular" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                  <Input label="Persona de contacto" value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} />
                  <Input label="Correo electrónico" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Datos tributarios</h3>
                <p className="mb-2 text-xs text-slate-500">Según el RUT del proveedor. Definen el documento de la compra y las retenciones.</p>
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  <label className="flex items-start gap-3 px-3 py-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      checked={form.isObligatedToInvoice}
                      onChange={(e) => setForm({ ...form, isObligatedToInvoice: e.target.checked })}
                    />
                    <span>
                      Obligado a facturar electrónicamente
                      <span className="block text-xs text-slate-500">Si no, a sus compras se les hace documento soporte.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-3 px-3 py-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                      checked={form.incomeTaxDeclarant}
                      onChange={(e) => setForm({ ...form, incomeTaxDeclarant: e.target.checked })}
                    />
                    <span>
                      Declarante de renta
                      <span className="block text-xs text-slate-500">Si no declara, algunas retenciones cambian (servicios 6 % en vez de 4 %).</span>
                    </span>
                  </label>
                  {(
                    [
                      ["simpleTaxRegime", "O-47", "Régimen simple"],
                      ["selfWithholder", "O-15", "Autorretenedor"],
                      ["largeTaxpayer", "O-13", "Gran contribuyente"],
                    ] as const
                  ).map(([key, code, label]) => (
                    <label key={key} className="flex items-center gap-3 px-3 py-2 text-sm text-slate-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-slate-300"
                        checked={form[key]}
                        onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                      />
                      <span className="w-12 font-semibold text-slate-600">{code}</span>
                      {label}
                    </label>
                  ))}
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Régimen simple, autorretenedor o gran contribuyente: no se le practica retención en la fuente en las compras, pero sí ReteIVA.
                </p>
              </section>
            </div>
            {createMutation.isError && (
              <Alert tone="danger" className="mt-4">
                {(createMutation.error as Error).message}
              </Alert>
            )}
          </Card>
          <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
            <div className="flex items-center justify-end gap-3 pr-16">
              {supplierBlockReason && <span className="text-xs text-warning-600">{supplierBlockReason}</span>}
              <Button type="button" variant="secondary" onClick={closeForm}>
                Cancelar
              </Button>
              <Button type="submit" loading={createMutation.isPending} disabled={supplierBlockReason !== null}>
                {editingId ? "Guardar cambios" : "Guardar proveedor"}
              </Button>
            </div>
          </div>
        </form>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por nombre o NIT…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <label className="text-xs font-medium text-slate-700">
                Tipo
                <Select className="mt-1" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as SupplierTypeFilter)}>
                  <option value="all">Todos</option>
                  <option value="invoice">Factura electrónica</option>
                  <option value="support">Documento soporte</option>
                </Select>
              </label>
              <label className="flex h-10 items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={onlyWithoutMunicipality} onChange={(e) => setOnlyWithoutMunicipality(e.target.checked)} />
                Solo sin municipio asignado
              </label>
            </>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {all.length === 0 ? "Todavía no hay proveedores." : "Ningún proveedor coincide con la búsqueda."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>NIT / Cédula</Th>
                <Th>Proveedor</Th>
                <Th>Tipo</Th>
                <Th>Calidad tributaria</Th>
                <Th>Municipio</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {filtered.map((s) => (
                <TableRow key={s.id}>
                  <Td className="tabular-nums text-slate-600">
                    {s.documentType} {s.nit}
                  </Td>
                  <Td>
                    <div className="font-medium text-slate-900">{s.name}</div>
                    {(s.contactName || s.phone) && (
                      <div className="text-xs text-slate-600">{[s.contactName, s.phone].filter(Boolean).join(" · ")}</div>
                    )}
                  </Td>
                  <Td>
                    {s.isObligatedToInvoice ? <Badge tone="info">Factura electrónica</Badge> : <Badge tone="warning">Documento soporte</Badge>}
                  </Td>
                  <Td>
                    <div>{taxStatusLabel(s)}</div>
                    <div className="text-xs text-slate-600">{s.incomeTaxDeclarant ? "Declarante" : "No declarante"}</div>
                  </Td>
                  <Td>{s.municipalityCode ?? <Badge tone="warning">Sin asignar</Badge>}</Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" className="whitespace-nowrap !bg-brand-50 !text-brand-700 hover:!bg-brand-100" onClick={() => setStatementFor(s)}>
                        Estado de cuenta
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => startEdit(s)}>
                        Editar
                      </Button>
                    </div>
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isLoading && all.length > 0 && <ListFooter shown={filtered.length} total={all.length} noun="proveedores" />}
      </Card>
      <ThirdPartyStatementDrawer
        party={statementFor && { name: statementFor.name, documentType: statementFor.documentType, document: statementFor.nit }}
        onClose={() => setStatementFor(null)}
      />
    </div>
  );
}

type SupplierTypeFilter = "all" | "invoice" | "support";

function PurchasesSection({ suppliers, openForm }: { suppliers: SupplierRecord[]; openForm: boolean }) {
  const queryClient = useQueryClient();
  // Desde el menu "Registrar compra" el formulario arranca abierto; desde la pestana, la lista primero.
  const [showForm, setShowForm] = useState(openForm);
  const [showSiigoImport, setShowSiigoImport] = useState(false);
  const [showDianReceived, setShowDianReceived] = useState(false);
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "REGISTERED" | "CANCELLED">("all");
  const [supportFilter, setSupportFilter] = useState<"all" | "with" | "pending">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "invoice" | "support">("all");
  const user = useAuthStore((s) => s.user);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const { data, isLoading } = useQuery({ queryKey: ["purchases"], queryFn: listPurchases });
  // Documento soporte (proveedor no obligado a facturar): ver su PDF y reenviarlo si fue rechazado.
  const canManageElectronic = hasPermission("electronic-invoicing.manage");
  const supportPdfMutation = useMutation({ mutationFn: openSupportDocumentPdf });
  const supportResubmitMutation = useMutation({
    mutationFn: resubmitSupportDocument,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["purchases"] }),
  });
  // Quien registra compras normalmente ya tiene accounting.read (CONTADOR/ADMINISTRADOR) -- a
  // diferencia del POS, no hay un caso de uso tipo CAJERO sin acceso aqui, pero se gatea igual
  // por consistencia con el resto de la app.
  const canApplyWithholdings = hasPermission("accounting.read");
  const { data: withholdingConcepts } = useQuery({
    queryKey: ["withholding-concepts"],
    queryFn: listWithholdingConcepts,
    enabled: canApplyWithholdings,
  });
  const activeConcepts = withholdingConcepts?.data.filter((c) => c.isActive) ?? [];

  const [quickSupplier, setQuickSupplier] = useState(EMPTY_QUICK_SUPPLIER);
  const { data: employeesData } = useQuery({
    queryKey: ["employees", "for-suppliers"],
    queryFn: () => listEmployees(),
    enabled: hasPermission("employee.read"),
    retry: false,
  });
  // Empleados que todavia no son proveedores (misma cedula): aparecen tambien en el buscador.
  const supplierDocuments = new Set(suppliers.map((s) => s.nit.replace(/\D/g, "")));
  const employeesNotSuppliers = (employeesData?.data ?? []).filter((e) => !supplierDocuments.has(e.documentNumber.replace(/\D/g, "")));
  // Municipio de la empresa: punto de partida para el proveedor rapido (casi siempre es local).
  const { data: companyProfile } = useQuery({ queryKey: ["company-profile"], queryFn: getCompanyProfile, retry: false, staleTime: 300_000 });
  const [form, setForm] = useState({
    supplierId: "",
    invoiceNumber: "",
    subtotal: "",
    taxTotal: "",
    // Fecha real de la compra: hoy, o la de la cuenta de cobro si se registra despues.
    purchaseDate: todayStr(),
    dueDate: todayStr(),
    // Multi-moneda informativa (item 33 de docs/ALCANCE.md) -- ver POSPage.tsx, mismo criterio.
    currency: "COP",
    exchangeRate: "",
  });
  // Helper de solo-UI: calcula form.taxTotal a partir de un % en vez de que el usuario tenga que
  // sacar la cuenta a mano (mismo bug que se corrigio en ExpensesPage.tsx: un campo "IVA" que
  // esperaba el valor en pesos, no el %, sumaba literalmente 1.500.000 + 19). Se deja taxTotal
  // editable de forma independiente porque la extraccion por IA (extractMutation) llena un valor
  // ya calculado desde la foto/PDF de la factura, no un %.
  const [taxPercentHelper, setTaxPercentHelper] = useState("");
  const [withholdings, setWithholdings] = useState<PurchaseWithholdingInput[]>([]);
  const [extractResult, setExtractResult] = useState<ExtractPurchaseInvoiceResult | null>(null);
  const [fileTypeError, setFileTypeError] = useState(false);
  const invoiceFileInputRef = useRef<HTMLInputElement>(null);
  // Renglones que entran al inventario con la compra (ver PurchaseItemsEditor) -- vacio = solo contabiliza.
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [registeredMessage, setRegisteredMessage] = useState("");
  // Compra de un servicio (contrato AIU, honorarios, mantenimiento...): va a una cuenta de gasto, sin inventario.
  const [isService, setIsService] = useState(false);
  // Renglones "Gasto / Cuenta contable" (como el documento soporte de Siigo): cada uno con su cuenta del
  // PUC de las clases 5, 6 o 7, su valor y su retencion. El subtotal es la suma de los renglones.
  const [expenseLines, setExpenseLines] = useState<ExpenseLine[]>([{ ...EMPTY_EXPENSE_LINE }]);
  // Forma de pago (como Siigo): a credito queda en la cuenta por pagar elegida (vacia = 2205); de
  // contado el pago sale de una vez de la caja (vacia = Caja general) o del banco (vacio = principal).
  const [payment, setPayment] = useState({ form: "CREDIT" as "CREDIT" | "CASH" | "BANK", payableAccountId: "", cashAccountId: "", bankAccountId: "" });
  // «Ver contabilizacion» (como Siigo): el comprobante antes de crear, con las cuentas que se cambien a mano.
  const [entryPreview, setEntryPreview] = useState<PurchaseEntryPreview | null>(null);
  const [previewKey, setPreviewKey] = useState("");
  const [accountOverrides, setAccountOverrides] = useState<Record<string, string>>({});
  const { data: chartAccounts } = useQuery({ queryKey: ["accounts"], queryFn: listAccounts, enabled: isService || canApplyWithholdings || entryPreview !== null });

  const extractMutation = useMutation({
    mutationFn: async (file: File) => {
      const fileBase64 = await fileToBase64(file);
      return extractPurchaseInvoice(fileBase64, invoiceFileType(file));
    },
    onSuccess: (result) => {
      setExtractResult(result);
      setShowForm(true);
      setTaxPercentHelper("");
      const { extracted, matchedSupplier, suggestedDueDate } = result;
      setForm((prev) => ({
        ...prev,
        supplierId: matchedSupplier?.id ?? prev.supplierId,
        invoiceNumber: extracted.invoiceNumber ?? prev.invoiceNumber,
        subtotal: extracted.subtotal != null ? String(extracted.subtotal) : prev.subtotal,
        taxTotal: extracted.taxTotal != null ? String(extracted.taxTotal) : prev.taxTotal,
        purchaseDate: extracted.issueDate && extracted.issueDate.slice(0, 10) <= todayStr() ? extracted.issueDate.slice(0, 10) : prev.purchaseDate,
        dueDate: suggestedDueDate ?? prev.dueDate,
        currency: extracted.currency || prev.currency,
      }));
      setLines(linesFromExtraction(result));
    },
  });

  // "Causar" desde Facturas recibidas DIAN: el listado de la DIAN trae proveedor, numero, fecha, IVA, total y
  // CUFE (no el detalle). Se arma el mismo resultado que deja el lector del XML para reusar su flujo
  // (crear el proveedor si no existe, guardar el CUFE para RADIAN).
  function causeFromDianList(row: DianReceivedRow) {
    setRegisteredMessage("");
    setTaxPercentHelper("");
    setLines([]);
    setExtractResult({
      extracted: {
        supplierName: row.issuerName,
        supplierNit: row.issuerNit,
        invoiceNumber: row.number,
        issueDate: row.issueDate,
        subtotal: row.subtotal,
        taxTotal: row.iva,
        total: row.total,
        currency: "COP",
        items: [],
        warnings: [],
        // Un CUFE que no tiene la forma de la DIAN no se guarda (el servidor lo rechazaria y bloquearia la compra).
        cufe: /^[0-9a-f]{40,200}$/i.test(row.cufe) ? row.cufe : null,
        source: "DIAN_LIST",
      },
      matchedSupplier: row.supplier ? { id: row.supplier.id, name: row.supplier.name, nit: row.issuerNit } : null,
      suggestedDueDate: null,
      lines: [],
      supplierDetails: null,
      alreadyRegistered: false,
    });
    setForm((prev) => ({
      ...prev,
      supplierId: row.supplier?.id ?? "",
      invoiceNumber: row.number,
      subtotal: String(row.subtotal),
      taxTotal: String(row.iva),
      purchaseDate: row.issueDate && row.issueDate <= todayStr() ? row.issueDate : todayStr(),
      dueDate: row.issueDate && row.issueDate > todayStr() ? row.issueDate : todayStr(),
      currency: "COP",
    }));
    setShowForm(true);
    // El formulario queda debajo del listado de la DIAN: se lleva la vista hasta el.
    setTimeout(() => document.getElementById("purchase-extract-notes")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  // "Causar compra" desde Soporte por legalizar: el soporte pasa por el mismo lector.
  const pendingSupport = usePendingSupportFromUrl((file) => {
    setShowForm(true);
    setExtractResult(null);
    setRegisteredMessage("");
    extractMutation.mutate(file);
  });

  function handleInvoiceFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // permite volver a elegir el mismo archivo si se corrige algo y se reintenta
    if (!file) return;
    if (!ACCEPTED_INVOICE_TYPES.includes(invoiceFileType(file))) {
      setFileTypeError(true);
      return;
    }
    setFileTypeError(false);
    setExtractResult(null);
    setRegisteredMessage("");
    extractMutation.mutate(file);
  }

  // Servicio o gasto: el subtotal sale de los renglones; si no, es el que se escribe.
  const subtotalValue = isService ? expenseLinesTotal(expenseLines) : Number(form.subtotal) || 0;
  const total = subtotalValue + (Number(form.taxTotal) || 0);
  // Proveedor rapido: para compras sencillas a personas que no facturan (ej. el motocarro que bota
  // escombros). La DIAN exige nombre y cedula en el documento soporte; lo demas puede ir vacio.
  const isQuickSupplier = form.supplierId === QUICK_SUPPLIER;
  const selectedEmployee = form.supplierId.startsWith(EMPLOYEE_PREFIX)
    ? employeesNotSuppliers.find((e) => e.id === form.supplierId.slice(EMPLOYEE_PREFIX.length)) ?? null
    : null;
  const selectedSupplier = selectedEmployee
    ? { isObligatedToInvoice: false, incomeTaxDeclarant: false, simpleTaxRegime: false, selfWithholder: false, largeTaxpayer: false }
    : isQuickSupplier
    ? { isObligatedToInvoice: false, incomeTaxDeclarant: quickSupplier.incomeTaxDeclarant, simpleTaxRegime: quickSupplier.simpleTaxRegime, selfWithholder: false, largeTaxpayer: false }
    : suppliers.find((s) => s.id === form.supplierId);
  // Documento soporte de una compra de dias atras: se envia como acumulado semanal con su fecha real.
  // La DIAN lo espera dentro de los ultimos 6 dias; mas antiguo igual queda valido, con una notificacion.
  const purchaseDaysAgo = form.purchaseDate ? Math.round((Date.parse(todayStr()) - Date.parse(form.purchaseDate)) / 86_400_000) : 0;
  const purchaseDateHint =
    selectedSupplier && !selectedSupplier.isObligatedToInvoice && purchaseDaysAgo > 0
      ? purchaseDaysAgo > 6
        ? "Documento soporte: sale con fecha de hoy e indica esta fecha de compra. Tiene más de 6 días: la DIAN lo acepta, pero con una notificación."
        : "Documento soporte: sale con fecha de hoy e indica esta fecha de compra (acumulado semanal)."
      : undefined;
  const uvt = withholdingConcepts?.uvt ?? null;
  // Misma regla que el servidor: base minima en UVT y tarifa de no declarante.
  // Con renglones de gasto, la retencion va por renglon (base = suma de los renglones con ese concepto).
  const effectiveWithholdings = isService ? expenseLineWithholdingBases(expenseLines) : withholdings;
  const withholdingPreview = effectiveWithholdings.map((w) => {
    const concept = activeConcepts.find((c) => c.id === w.withholdingConceptId);
    if (!concept) return { applies: false, ratePercent: 0, minimum: 0, exemption: null, amount: 0, name: "" };
    const p = previewPurchaseWithholding(concept, w.base, subtotalValue, selectedSupplier?.incomeTaxDeclarant ?? true, uvt, selectedSupplier);
    return { ...p, amount: p.applies ? calculateTax(w.base, p.ratePercent) : 0, name: concept.name };
  });
  const retentionTotal = round2(withholdingPreview.reduce((sum, p) => sum + p.amount, 0));
  const netTotal = round2(total - retentionTotal);
  const linesIncomplete = !isService && lines.some((l) => lineProblem(l) !== null);
  const linesOff = !isService && lines.length > 0 && !linesMatchSubtotal(lines, subtotalValue);
  const expenseLineIssue = isService ? expenseLines.map((l, i) => ({ i, problem: expenseLineProblem(l) })).find((x) => x.problem) : undefined;
  // Por que el boton de registrar esta deshabilitado (antes solo se veia gris, sin explicacion).
  const submitBlockReason =
    !form.supplierId
      ? "Elija el proveedor."
      : isQuickSupplier && (quickSupplier.name.trim().length < 2 || !/^\d{5,12}$/.test(quickSupplier.nit.trim()))
      ? "Escriba el nombre y la cédula (solo números) del proveedor nuevo."
      : form.currency !== "COP" && !(Number(form.exchangeRate) > 0)
      ? "Falta la TRM de la moneda."
      : expenseLineIssue
        ? `Línea ${expenseLineIssue.i + 1} del gasto: ${expenseLineIssue.problem}.`
      : !(total > 0)
        ? "Escriba el valor de la compra."
      : linesIncomplete
        ? "Hay un producto incompleto en «Productos que entran al inventario»: complételo o quítelo."
        : linesOff
          ? "Los productos no suman el subtotal de la factura: corrija cantidades o costos, o quite los productos."
          : null;

  // Lo que se manda al crear la compra y al «Ver contabilizacion» (mismos datos, mismo comprobante).
  function purchasePayload(supplierId: string): CreatePurchaseInput {
    return {
      branchId: user!.branchId!,
      supplierId,
      invoiceNumber: form.invoiceNumber,
      subtotal: subtotalValue,
      taxTotal: Number(form.taxTotal) || 0,
      total,
      dueDate: form.dueDate,
      ...(form.purchaseDate && form.purchaseDate !== todayStr() ? { date: form.purchaseDate } : {}),
      // CUFE del XML importado (solo si sigue siendo esa misma factura): habilita el Registro de eventos.
      ...(extractResult?.extracted.cufe && extractResult.extracted.invoiceNumber === form.invoiceNumber ? { cufe: extractResult.extracted.cufe } : {}),
      // Con renglones de gasto la retencion va en cada renglon.
      withholdings: isService ? [] : withholdings,
      payment: {
        form: payment.form,
        ...(payment.form === "CREDIT" && payment.payableAccountId ? { payableAccountId: payment.payableAccountId } : {}),
        ...(payment.form === "CASH" && payment.cashAccountId ? { cashAccountId: payment.cashAccountId } : {}),
        ...(payment.form === "BANK" && payment.bankAccountId ? { bankAccountId: payment.bankAccountId } : {}),
      },
      ...(form.currency !== "COP" ? { currency: form.currency, exchangeRate: Number(form.exchangeRate) } : {}),
      ...(isService
        ? {
            expenseLines: expenseLines.map((l) => ({
              accountId: l.accountId,
              description: l.description.trim(),
              quantity: Number(l.quantity),
              unitPrice: Number(l.unitPrice),
              ...(l.withholdingConceptId ? { withholdingConceptId: l.withholdingConceptId } : {}),
            })),
          }
        : lines.length > 0
          ? { items: linesToItems(lines) }
          : {}),
    };
  }
  const payloadKey = JSON.stringify(purchasePayload(form.supplierId));
  // Si la compra cambia despues de ver la contabilizacion, esa vista (y sus cuentas cambiadas) ya no aplica.
  useEffect(() => {
    if (entryPreview && payloadKey !== previewKey) {
      setEntryPreview(null);
      setAccountOverrides({});
    }
  }, [payloadKey, previewKey, entryPreview]);
  const previewMutation = useMutation({
    // Con las cuentas cambiadas: se vuelve a calcular para que el pago de contado muestre la cuenta nueva.
    mutationFn: (overrides: Record<string, string>) => {
      const { supplierId, ...rest } = purchasePayload(form.supplierId);
      const pending = selectedEmployee || isQuickSupplier;
      return previewPurchaseEntry({
        ...rest,
        ...(pending
          ? { supplierProfile: { incomeTaxDeclarant: selectedSupplier!.incomeTaxDeclarant, simpleTaxRegime: selectedSupplier!.simpleTaxRegime } }
          : { supplierId }),
        ...(Object.keys(overrides).length > 0 ? { accountOverrides: overrides } : {}),
      });
    },
    onSuccess: (preview, overrides) => {
      setEntryPreview(preview);
      setPreviewKey(payloadKey);
      setAccountOverrides(overrides);
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      let supplierId = form.supplierId;
      if (selectedEmployee) {
        // Primera compra a un empleado: queda creado como proveedor (no obligado a facturar, lleva documento soporte).
        const created = await createSupplier({
          name: employeeFullName(selectedEmployee),
          nit: selectedEmployee.documentNumber.replace(/\D/g, ""),
          documentType: selectedEmployee.documentType || "CC",
          phone: selectedEmployee.phone || undefined,
          email: selectedEmployee.email || undefined,
          address: selectedEmployee.address || undefined,
          municipalityCode: companyProfile?.municipalityCode || undefined,
          isObligatedToInvoice: false,
          incomeTaxDeclarant: false,
          simpleTaxRegime: false,
        });
        supplierId = created.id;
        setForm((prev) => ({ ...prev, supplierId }));
        await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      } else if (isQuickSupplier) {
        const created = await createSupplier({
          name: quickSupplier.name.trim(),
          nit: quickSupplier.nit.trim(),
          documentType: "CC",
          phone: quickSupplier.phone.trim() || undefined,
          municipalityCode: quickSupplier.municipalityCode || undefined,
          isObligatedToInvoice: false,
          incomeTaxDeclarant: quickSupplier.incomeTaxDeclarant,
          simpleTaxRegime: quickSupplier.simpleTaxRegime,
        });
        supplierId = created.id;
        // Si la compra falla, el proveedor ya existe: queda elegido para no crearlo dos veces.
        setForm((prev) => ({ ...prev, supplierId }));
        setQuickSupplier(EMPTY_QUICK_SUPPLIER);
        await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      }
      return createPurchase({
        ...purchasePayload(supplierId),
        // Cuentas cambiadas en «Ver contabilizacion» (solo si la vista sigue siendo de esta misma compra).
        ...(entryPreview && Object.keys(accountOverrides).length > 0 ? { accountOverrides } : {}),
      });
    },
    onSuccess: (purchase) => {
      setEntryPreview(null);
      setAccountOverrides({});
      void pendingSupport.markPosted("PURCHASE", purchase.id, purchase.invoiceNumber);
      queryClient.invalidateQueries({ queryKey: ["purchases"] });
      queryClient.invalidateQueries({ queryKey: ["accounts-payable"] });
      if (purchase.goodsReceiptId) {
        queryClient.invalidateQueries({ queryKey: ["products"] });
        queryClient.invalidateQueries({ queryKey: ["goods-receipts"] });
      }
      const created = purchase.createdProductIds.length;
      setRegisteredMessage(
        (purchase.goodsReceiptId
          ? `Compra ${purchase.invoiceNumber} registrada y contabilizada. ${lines.length === 1 ? "1 producto entro" : `${lines.length} productos entraron`} al inventario${created > 0 ? ` (${created === 1 ? "1 nuevo" : `${created} nuevos`})` : ""}.`
          : `Compra ${purchase.invoiceNumber} registrada y contabilizada${isService ? " a las cuentas de gasto elegidas" : " (sin movimiento de inventario)"}.`) +
          (payment.form !== "CREDIT" ? " Quedó pagada de contado." : "") +
          (purchase.skippedWithholdings.length > 0 ? ` No se practicaron: ${purchase.skippedWithholdings.join("; ")}.` : "")
      );
      setLines([]);
      setForm({ supplierId: "", invoiceNumber: "", subtotal: "", taxTotal: "", purchaseDate: todayStr(), dueDate: todayStr(), currency: "COP", exchangeRate: "" });
      setTaxPercentHelper("");
      setWithholdings([]);
      setIsService(false);
      setExpenseLines([{ ...EMPTY_EXPENSE_LINE }]);
      setPayment({ form: "CREDIT", payableAccountId: "", cashAccountId: "", bankAccountId: "" });
      setExtractResult(null);
    },
  });

  // Proveedor que no existe todavia: se crea con los datos exactos del XML DIAN (como Siigo).
  const createSupplierFromInvoiceMutation = useMutation({
    mutationFn: () => {
      const { extracted, supplierDetails } = extractResult!;
      return createSupplier({
        name: extracted.supplierName!.trim(),
        nit: extracted.supplierNit!.trim(),
        documentType: supplierDetails?.documentType ?? "NIT",
        email: supplierDetails?.email ?? undefined,
        phone: supplierDetails?.phone ?? undefined,
        address: supplierDetails?.address ?? undefined,
        municipalityCode: supplierDetails?.municipalityCode && /^\d{5}$/.test(supplierDetails.municipalityCode) ? supplierDetails.municipalityCode : undefined,
        // Emitio factura electronica: esta obligado a facturar (no lleva documento soporte).
        isObligatedToInvoice: true,
      });
    },
    onSuccess: async (supplier) => {
      await queryClient.invalidateQueries({ queryKey: ["suppliers"] });
      setForm((prev) => ({ ...prev, supplierId: supplier.id }));
      setExtractResult((prev) => (prev ? { ...prev, matchedSupplier: { id: supplier.id, name: supplier.name, nit: supplier.nit } } : prev));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: cancelPurchase,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["purchases"] }),
  });

  function supplierName(id: string): string {
    return suppliers.find((s) => s.id === id)?.name ?? id;
  }

  const allPurchases = data?.data ?? [];
  // Pendiente = proveedor no obligado a facturar cuya compra activa no tiene documento soporte aceptado
  // (no se genero, quedo rechazado o sin respuesta) -- mismo criterio que SupportDocumentCell.
  const supportPending = (p: PurchaseRecord) => {
    if (p.status === "CANCELLED" || p.importedFrom) return false;
    if (p.supportDocument) return p.supportDocument.status !== "ACCEPTED";
    return !(suppliers.find((s) => s.id === p.supplierId)?.isObligatedToInvoice ?? true);
  };
  const pendingSupportCount = allPurchases.filter(supportPending).length;
  // Como Siigo: "Factura de compra" (el proveedor factura) o "Documento soporte" (no obligado a facturar).
  const isSupportDocument = (p: PurchaseRecord) =>
    p.externalNumber ? p.externalNumber.startsWith("DS") : !!p.supportDocument || !(suppliers.find((s) => s.id === p.supplierId)?.isObligatedToInvoice ?? true);
  const transactionType = (p: PurchaseRecord) => (isSupportDocument(p) ? "Documento soporte" : "Factura de compra");
  const purchaseTerm = search.trim().toLowerCase();
  const filteredPurchases = allPurchases.filter((p) => {
    if (purchaseTerm) {
      const supplier = suppliers.find((s) => s.id === p.supplierId);
      const haystack = `${p.invoiceNumber} ${supplier?.name ?? ""} ${supplier?.nit ?? ""} ${p.supportDocument?.fullNumber ?? ""}`.toLowerCase();
      if (!haystack.includes(purchaseTerm)) return false;
    }
    if (statusFilter !== "all" && p.status !== statusFilter) return false;
    if (typeFilter === "invoice" && isSupportDocument(p)) return false;
    if (typeFilter === "support" && !isSupportDocument(p)) return false;
    if (supportFilter === "with" && !p.supportDocument) return false;
    if (supportFilter === "pending" && !supportPending(p)) return false;
    return true;
  });
  const purchaseFilters: ActiveFilter[] = [];
  if (typeFilter !== "all") {
    purchaseFilters.push({ label: typeFilter === "support" ? "Documento soporte" : "Factura de compra", onRemove: () => setTypeFilter("all") });
  }
  if (statusFilter !== "all") purchaseFilters.push({ label: `Estado: ${PURCHASE_STATUS_LABEL[statusFilter]}`, onRemove: () => setStatusFilter("all") });
  if (supportFilter !== "all") {
    purchaseFilters.push({
      label: supportFilter === "with" ? "Con documento soporte" : "Doc. soporte pendiente",
      onRemove: () => setSupportFilter("all"),
    });
  }

  function exportPurchases() {
    const rows: unknown[][] = [
      ["Tipo de transacción", "Comprobante", "Factura proveedor", "Fecha elaboración", "Proveedor", "Identificación", "Subtotal", "IVA", "Total", "Retenciones", "Neto a pagar", "Estado", "Envío a la DIAN"],
      ...filteredPurchases.map((p) => {
        const supplier = suppliers.find((s) => s.id === p.supplierId);
        return [
          transactionType(p),
          p.supportDocument?.fullNumber ?? p.externalNumber ?? "",
          p.invoiceNumber,
          documentDay(p.createdAt),
          supplier?.name ?? "",
          supplier?.nit ?? "",
          p.subtotal,
          p.taxTotal,
          p.total,
          p.retentionTotal,
          p.total - p.retentionTotal,
          PURCHASE_STATUS_LABEL[p.status] ?? p.status,
          p.supportDocument ? `${p.supportDocument.fullNumber} (${SUPPORT_DOCUMENT_STATUS[p.supportDocument.status]?.label ?? p.supportDocument.status})` : "",
        ];
      }),
    ];
    return downloadWorkbook("compras-y-documento-soporte.xlsx", "Compras", rows, [18, 14, 16, 12, 36, 14, 14, 12, 14, 13, 14, 11, 26]);
  }

  return (
    <div className="space-y-6">
      {pendingSupport.banner}
      {showSiigoImport && <SiigoPurchasesImport onClose={() => setShowSiigoImport(false)} />}
      {showDianReceived && <DianReceivedSection onClose={() => setShowDianReceived(false)} onCausar={causeFromDianList} />}
      <PageHeader
        title="Compras y Documento Soporte"
        subtitle={`${allPurchases.length} documentos · ${pendingSupportCount} documentos soporte pendientes de envío a la DIAN`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportPurchases()} disabled={filteredPurchases.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            <Button
              variant="secondary"
              loading={extractMutation.isPending}
              onClick={() => invoiceFileInputRef.current?.click()}
              title="Suba el XML o el ZIP de la factura electrónica (datos exactos), o una foto/PDF (se lee con IA): se llenan los datos y sus productos. Revise siempre antes de registrar."
            >
              <ScanLine size={16} aria-hidden="true" />
              Importar factura (XML, ZIP, foto o PDF)
            </Button>
            <Button
              variant="secondary"
              onClick={() => setShowDianReceived((v) => !v)}
              title="Suba el Excel de «Documentos recibidos» del portal de la DIAN: Contapro le dice qué facturas de proveedores faltan por causar"
            >
              <FileSearch size={16} aria-hidden="true" />
              Facturas recibidas DIAN
            </Button>
            <Button variant="secondary" onClick={() => setShowSiigoImport((v) => !v)}>
              <Upload size={16} aria-hidden="true" />
              Importar de Siigo
            </Button>
            <Button onClick={() => setShowForm((v) => !v)}>
              <Plus size={16} aria-hidden="true" />
              Nueva Compra / Doc Soporte
            </Button>
          </>
        }
      />
      <div>
        <input
          ref={invoiceFileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf,.xml,.zip,text/xml,application/xml,application/zip"
          className="hidden"
          onChange={handleInvoiceFileSelected}
        />

        {fileTypeError && (
          <Alert tone="danger" className="mt-3">
            Ese tipo de archivo no se puede leer. Suba el XML o el ZIP de la factura electrónica, una foto (JPG/PNG/WEBP) o un PDF.
          </Alert>
        )}
        {extractMutation.isError && (
          <Alert tone="danger" className="mt-3">
            {(extractMutation.error as Error).message}
          </Alert>
        )}
        {extractResult && (
          <div id="purchase-extract-notes" className="mt-3 scroll-mt-4 space-y-2">
            {extractResult.extracted.source === "XML" && (
              <Alert tone="info">
                Leída del XML de la factura electrónica: datos exactos del documento DIAN
                {extractResult.extracted.cufe ? ` (CUFE ${extractResult.extracted.cufe.slice(0, 12)}…)` : ""}.
              </Alert>
            )}
            {extractResult.extracted.source === "DIAN_LIST" && (
              <Alert tone="info">
                Datos tomados del listado de la DIAN (CUFE {extractResult.extracted.cufe?.slice(0, 12)}…): proveedor, número, fecha, IVA y total. El
                subtotal es el total menos el IVA. Elija la cuenta de gasto o los productos y registre.
              </Alert>
            )}
            {extractResult.extracted.warnings.map((w, i) => (
              <Alert key={i} tone={i === 0 && extractResult.alreadyRegistered ? "danger" : "warning"}>
                {w}
              </Alert>
            ))}
            {extractResult.matchedSupplier ? (
              <Alert tone="success">Proveedor identificado: {extractResult.matchedSupplier.name}. Revisa el resto de los datos abajo.</Alert>
            ) : extractResult.extracted.source !== "AI" && extractResult.extracted.supplierName && extractResult.extracted.supplierNit ? (
              <Alert tone="warning">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {extractResult.extracted.supplierName} (NIT {extractResult.extracted.supplierNit}
                    {extractResult.supplierDetails?.checkDigit ? `-${extractResult.supplierDetails.checkDigit}` : ""}) todavía no es proveedor en Contapro.
                  </span>
                  {hasPermission("suppliers.manage") && (
                    <Button size="sm" loading={createSupplierFromInvoiceMutation.isPending} onClick={() => createSupplierFromInvoiceMutation.mutate()}>
                      Crear proveedor con los datos de la factura
                    </Button>
                  )}
                </div>
                {createSupplierFromInvoiceMutation.isError && (
                  <p className="mt-1 text-sm">{(createSupplierFromInvoiceMutation.error as Error).message}</p>
                )}
              </Alert>
            ) : (
              <Alert tone="warning">No se pudo identificar el proveedor automaticamente -- eligelo a mano abajo.</Alert>
            )}
          </div>
        )}
      </div>

      {showForm && (
      <>
      <Card className="mb-4">
        <form
          id="purchase-form"
          onSubmit={(e) => {
            e.preventDefault();
            setRegisteredMessage("");
            createMutation.mutate();
          }}
        >
          {/* Encabezado tipo documento, como la «Nueva factura de compra» de Siigo. */}
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-2xl font-light text-brand-600">Nueva factura de compra</h2>
              <p className="mt-1 text-xs text-slate-500">
                O documento soporte, si el proveedor no está obligado a facturar: Contapro lo genera solo.
              </p>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => setShowForm(false)}>
              Cerrar
            </Button>
          </div>

          <div className="mb-5 grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
            <div>
              <span className="mb-1 block text-sm font-medium text-slate-700">Proveedor</span>
              <PartyCombobox
                ariaLabel="Proveedor"
                parties={[
                  ...suppliers.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name, document: s.nit })),
                  ...employeesNotSuppliers.map((e) => ({ id: `${EMPLOYEE_PREFIX}${e.id}`, name: `${employeeFullName(e)} (empleado)`, document: e.documentNumber })),
                ]}
                value={form.supplierId}
                onChange={(value) => {
                  setForm({ ...form, supplierId: value });
                  if (value === QUICK_SUPPLIER && !quickSupplier.municipalityCode && companyProfile?.municipalityCode) {
                    setQuickSupplier({ ...quickSupplier, municipalityCode: companyProfile.municipalityCode });
                  }
                }}
                special={[{ value: QUICK_SUPPLIER, label: "+ Proveedor nuevo (rápido, no factura)", create: true }]}
              />
            </div>
            <Input
              label="No. factura del proveedor"
              placeholder="ej. FE 1234"
              value={form.invoiceNumber}
              onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
              required
            />
            {selectedEmployee && (
              <p className="rounded-lg border border-brand-200 bg-brand-50/40 p-3 text-sm text-slate-700 md:col-span-2">
                <b>{employeeFullName(selectedEmployee)}</b> es empleado y todavía no es proveedor. Al registrar la compra queda creado como
                proveedor no obligado a facturar (lleva documento soporte), con su cédula, teléfono y dirección. Si declara renta o es de
                régimen simple, corríjalo después en Proveedores.
              </p>
            )}
            {isQuickSupplier && (
              <div className="rounded-lg border border-brand-200 bg-brand-50/40 p-3 md:col-span-2">
                <p className="mb-2 text-sm font-medium text-slate-900">Proveedor nuevo que no factura</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <Input
                    label="Nombre completo *"
                    value={quickSupplier.name}
                    onChange={(e) => setQuickSupplier({ ...quickSupplier, name: e.target.value })}
                  />
                  <Input
                    label="Cédula *"
                    inputMode="numeric"
                    placeholder="Solo números"
                    value={quickSupplier.nit}
                    onChange={(e) => setQuickSupplier({ ...quickSupplier, nit: e.target.value.replace(/\D/g, "") })}
                  />
                  <Input label="Celular" value={quickSupplier.phone} onChange={(e) => setQuickSupplier({ ...quickSupplier, phone: e.target.value })} />
                  <MunicipalitySelect
                    value={quickSupplier.municipalityCode}
                    onChange={(m) => setQuickSupplier({ ...quickSupplier, municipalityCode: m?.code ?? "" })}
                  />
                </div>
                <label className="mt-2 flex items-center gap-2 text-sm text-slate-700" title="Si no declara renta, algunas retenciones tienen otra tarifa (servicios 6 % en vez de 4 %)">
                  <input
                    type="checkbox"
                    checked={quickSupplier.incomeTaxDeclarant}
                    onChange={(e) => setQuickSupplier({ ...quickSupplier, incomeTaxDeclarant: e.target.checked })}
                  />
                  Declara renta
                </label>
                <label className="mt-1 flex items-center gap-2 text-sm text-slate-700" title="No se le practica retención en la fuente; la ReteIVA sí">
                  <input
                    type="checkbox"
                    checked={quickSupplier.simpleTaxRegime}
                    onChange={(e) => setQuickSupplier({ ...quickSupplier, simpleTaxRegime: e.target.checked })}
                  />
                  Régimen simple (no se le practica retención en la fuente)
                </label>
                <p className="mt-1 text-xs text-slate-500">
                  Se guarda como proveedor no obligado a facturar, así que la compra genera documento soporte. La próxima vez ya aparece en la
                  lista. Para completar sus datos (dirección, correo), edítelo en Proveedores.
                </p>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Input
                type="date"
                label="Fecha de la compra"
                title="Día en que se hizo la compra o se prestó el servicio. Si es anterior a hoy, el asiento y el documento soporte llevan esta fecha."
                max={todayStr()}
                value={form.purchaseDate}
                onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
                hint={purchaseDateHint}
                required
              />
              <Input
                type="date"
                label="Vencimiento"
                title={payment.form === "CREDIT" ? "Fecha de vencimiento de la factura" : "De contado no tiene vencimiento"}
                disabled={payment.form !== "CREDIT"}
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select label="Moneda" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                <option value="COP">COP (pesos)</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </Select>
              {form.currency !== "COP" && (
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  label="TRM (COP por 1 unidad)"
                  value={form.exchangeRate}
                  onChange={(e) => setForm({ ...form, exchangeRate: e.target.value })}
                  required
                />
              )}
            </div>
          </div>

          <h3 className="mb-2 text-base font-medium text-brand-600">¿Qué se compró?</h3>
          <div className="rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300"
                checked={isService}
                onChange={(e) => {
                  setIsService(e.target.checked);
                  if (e.target.checked) setLines([]);
                }}
              />
              Es un servicio o gasto, no mercancía (contrato AIU, honorarios, mantenimiento, arriendo...)
            </label>
            {isService && (
              <div className="mt-3">
                <ExpenseLinesEditor
                  lines={expenseLines}
                  onChange={setExpenseLines}
                  accounts={chartAccounts?.data ?? []}
                  concepts={activeConcepts}
                  canWithhold={canApplyWithholdings}
                />
                <p className="mt-2 text-xs text-slate-500">
                  Como en Siigo: cada línea va a su cuenta de costo o gasto (clases 5, 6 y 7) con su propia retención. No entra nada al
                  inventario. Si no aparece la cuenta que necesita, créela en Contabilidad → Plan de cuentas.
                </p>
              </div>
            )}
          </div>
          {!isService && (
            <div className="mt-3">
              <PurchaseItemsEditor
                lines={lines}
                onChange={setLines}
                subtotal={subtotalValue}
                onUseAsSubtotal={(value) => {
                  setTaxPercentHelper("");
                  setForm((prev) => ({ ...prev, subtotal: String(value) }));
                }}
              />
            </div>
          )}

          {/* Abajo: retenciones a la izquierda, valores de la factura y total a la derecha (como Siigo). */}
          <div className="mt-6 grid grid-cols-1 gap-6 border-t border-slate-200 pt-5 lg:grid-cols-[1fr_360px]">
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-base font-medium text-brand-600">Retenciones al proveedor</h3>
                {!isService && canApplyWithholdings && Number(form.subtotal) > 0 && activeConcepts.length > 0 && (
                  <button
                    type="button"
                    className="text-sm font-medium text-brand-600 hover:underline"
                    onClick={() => {
                      const first = activeConcepts[0];
                      if (!first) return;
                      setWithholdings((prev) => [...prev, { withholdingConceptId: first.id, base: Number(form.subtotal) }]);
                    }}
                  >
                    + Agregar retención
                  </button>
                )}
              </div>
              {!canApplyWithholdings ? (
                <p className="text-xs text-slate-500">La empresa no practica retenciones.</p>
              ) : isService ? (
                withholdingPreview.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin retenciones. Elija la retención en cada línea del gasto si aplica.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {withholdingPreview.map((p, i) => (
                      <li key={i} className={p.applies ? "text-slate-700" : "text-warning-600"}>
                        {p.name} sobre {formatCOP(effectiveWithholdings[i]!.base)}:{" "}
                        {p.applies
                          ? `${p.ratePercent}% = ${formatCOP(p.amount)}`
                          : p.exemption
                            ? `no aplica (proveedor ${p.exemption})`
                            : `no aplica (base mínima ${formatCOP(p.minimum)})`}
                      </li>
                    ))}
                  </ul>
                )
              ) : !(Number(form.subtotal) > 0) ? (
                <p className="text-xs text-slate-500">Escriba primero el subtotal de la factura (a la derecha).</p>
              ) : withholdings.length === 0 ? (
                <p className="text-xs text-slate-500">Sin retenciones. Use «+ Agregar retención» si aplica (ej. servicios 4 %, compras 2,5 %).</p>
              ) : null}
              {!isService && withholdings.map((w, i) => (
                <div key={i} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                  <Select
                    className="min-w-[220px] flex-1"
                    value={w.withholdingConceptId}
                    onChange={(e) =>
                      setWithholdings((prev) => prev.map((row, idx) => (idx === i ? { ...row, withholdingConceptId: e.target.value } : row)))
                    }
                  >
                    {activeConcepts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.ratePercent}%)
                      </option>
                    ))}
                  </Select>
                  <Input
                    type="number"
                    min={0}
                    max={Number(form.subtotal)}
                    value={w.base}
                    title="Base de retencion"
                    className="w-32"
                    onChange={(e) => setWithholdings((prev) => prev.map((row, idx) => (idx === i ? { ...row, base: Number(e.target.value) } : row)))}
                  />
                  <span className={`w-44 text-xs ${withholdingPreview[i]?.applies ? "text-slate-600" : "text-warning-600"}`}>
                    {withholdingPreview[i]?.applies
                      ? `${withholdingPreview[i]!.ratePercent}% = ${formatCOP(withholdingPreview[i]!.amount)}`
                      : withholdingPreview[i]?.exemption
                        ? `No aplica: proveedor ${withholdingPreview[i]!.exemption}`
                        : `No aplica: base minima ${formatCOP(withholdingPreview[i]?.minimum ?? 0)}`}
                  </span>
                  <button
                    type="button"
                    aria-label={`Quitar retención ${i + 1}`}
                    title="Quitar retención"
                    className="rounded p-1 text-danger-500 hover:bg-danger-50"
                    onClick={() => setWithholdings((prev) => prev.filter((_, idx) => idx !== i))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
              {selectedSupplier && !selectedSupplier.incomeTaxDeclarant && effectiveWithholdings.length > 0 && (
                <p className="mb-2 text-xs text-slate-500">El proveedor no declara renta: se usa la tarifa de no declarante donde el concepto la tiene.</p>
              )}

              {/* Forma de pago, como en Siigo: define la cuenta del credito de la compra. */}
              <h3 className="mb-2 mt-5 text-base font-medium text-brand-600">Forma de pago</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select
                  label="Método de pago"
                  value={payment.form}
                  onChange={(e) => setPayment({ ...payment, form: e.target.value as typeof payment.form })}
                >
                  <option value="CREDIT">Crédito (queda en cuentas por pagar)</option>
                  <option value="CASH">Contado - efectivo (caja)</option>
                  <option value="BANK">Contado - banco (transferencia)</option>
                </Select>
                {payment.form === "CREDIT" && (
                  <div>
                    <span className="mb-1 block text-sm font-medium text-slate-700">Cuenta por pagar</span>
                    <AccountCombobox
                      accounts={chartAccounts?.data ?? []}
                      value={payment.payableAccountId}
                      onChange={(payableAccountId) => setPayment({ ...payment, payableAccountId })}
                      filter={(a) => a.isActive && a.acceptsEntries && a.code.startsWith("2")}
                      placeholder="2205 Proveedores nacionales (si no elige otra)"
                    />
                  </div>
                )}
                {payment.form === "CASH" && (
                  <div>
                    <span className="mb-1 block text-sm font-medium text-slate-700">Caja</span>
                    <AccountCombobox
                      accounts={chartAccounts?.data ?? []}
                      value={payment.cashAccountId}
                      onChange={(cashAccountId) => setPayment({ ...payment, cashAccountId })}
                      filter={(a) => a.isActive && a.acceptsEntries && a.code.startsWith("1105")}
                      placeholder="1105 Caja general (si no elige otra)"
                    />
                  </div>
                )}
                {payment.form === "BANK" && (
                  <label className="block">
                    <span className="mb-1 block text-sm font-medium text-slate-700">Banco</span>
                    <BankAccountSelect method="TRANSFER" value={payment.bankAccountId} onChange={(bankAccountId) => setPayment({ ...payment, bankAccountId })} />
                    <span className="mt-1 block text-xs text-slate-500">Si no aparece la lista, sale del banco principal.</span>
                  </label>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {payment.form === "CREDIT"
                  ? "Queda pendiente en Cuentas por pagar; el recibo de pago debita esta misma cuenta."
                  : "Se registra el pago en el mismo momento, con la fecha de la compra: no queda saldo en Cuentas por pagar."}
              </p>
            </div>

            <div className="self-start rounded-lg bg-slate-50 p-4 text-sm">
              <Input
                type="number"
                label="Subtotal (antes de IVA)"
                className="text-right"
                value={isService ? String(subtotalValue) : form.subtotal}
                readOnly={isService}
                title={isService ? "Suma de las líneas del gasto" : undefined}
                onChange={(e) => setForm({ ...form, subtotal: e.target.value })}
                required
              />
              <div className="mt-3 grid grid-cols-[90px_1fr] gap-2">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  label="IVA %"
                  title="Opcional: calcula el valor del IVA"
                  className="text-right"
                  value={taxPercentHelper}
                  onChange={(e) => {
                    const pct = e.target.value;
                    setTaxPercentHelper(pct);
                    setForm((prev) => ({ ...prev, taxTotal: pct === "" ? prev.taxTotal : String(round2(calculateTax(subtotalValue, Number(pct) || 0))) }));
                  }}
                />
                <Input
                  type="number"
                  label="IVA ($ de la factura)"
                  className="text-right"
                  value={form.taxTotal}
                  onChange={(e) => {
                    setTaxPercentHelper("");
                    setForm({ ...form, taxTotal: e.target.value });
                  }}
                />
              </div>
              <div className="mt-4 space-y-1 border-t border-slate-200 pt-3 text-slate-600">
                <div className="flex justify-between">
                  <span>Total factura</span>
                  <span>{formatCOP(total)}</span>
                </div>
                {retentionTotal > 0 && (
                  <div className="flex justify-between">
                    <span>Retenciones</span>
                    <span className="text-danger-600">-{formatCOP(retentionTotal)}</span>
                  </div>
                )}
              </div>
              <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-3">
                <span className="text-base font-semibold text-slate-900">{retentionTotal > 0 ? "Neto a pagar" : "Total"}</span>
                <span className="text-2xl font-semibold text-slate-900">{formatCOP(retentionTotal > 0 ? netTotal : total)}</span>
              </div>
              {form.currency !== "COP" && Number(form.exchangeRate) > 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  Referencia en {form.currency}: {formatCurrency(round2(total / Number(form.exchangeRate)), form.currency)}
                </p>
              )}
            </div>
          </div>
        </form>
        {previewMutation.isError && (
          <Alert tone="danger" className="mt-3">
            {(previewMutation.error as Error).message}
          </Alert>
        )}
        {entryPreview && (
          <PurchaseEntryPreviewCard
            preview={entryPreview}
            accounts={chartAccounts?.data ?? []}
            overrides={accountOverrides}
            onChangeAccount={(key, accountId) => {
              const next = { ...accountOverrides, [key]: accountId };
              setAccountOverrides(next);
              previewMutation.mutate(next);
            }}
            onClose={() => {
              setEntryPreview(null);
              setAccountOverrides({});
            }}
          />
        )}
        {createMutation.isError && (
          <Alert tone="danger" className="mt-3">
            {(createMutation.error as Error).message}
          </Alert>
        )}
        {registeredMessage && (
          <Alert tone="success" className="mt-3">
            {registeredMessage}
          </Alert>
        )}
      </Card>
      {/* Barra fija abajo (Cancelar / Guardar de Siigo); pr-16 para que la burbuja del chat no tape el boton. */}
      <div className="sticky bottom-0 z-10 -mx-4 mb-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center justify-end gap-2 pr-16">
          <span className="mr-auto text-xs text-warning-600">{submitBlockReason}</span>
          <Button type="button" variant="ghost" onClick={() => setShowForm(false)}>
            Cancelar
          </Button>
          <Button type="button" variant="secondary" disabled={submitBlockReason !== null} loading={previewMutation.isPending} onClick={() => previewMutation.mutate(accountOverrides)}>
            {entryPreview ? "Actualizar contabilización" : "Ver contabilización"}
          </Button>
          <Button type="submit" form="purchase-form" disabled={submitBlockReason !== null} loading={createMutation.isPending}>
            {selectedSupplier && !selectedSupplier.isObligatedToInvoice ? "Crear documento soporte" : "Registrar compra"}
          </Button>
        </div>
      </div>
      </>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por factura, proveedor o NIT…"
          activeFilters={purchaseFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <label className="text-xs font-medium text-slate-700">
                Tipo de transacción
                <Select className="mt-1" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}>
                  <option value="all">Todos</option>
                  <option value="invoice">Factura de compra</option>
                  <option value="support">Documento soporte</option>
                </Select>
              </label>
              <label className="text-xs font-medium text-slate-700">
                Estado
                <Select className="mt-1" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                  <option value="all">Todos</option>
                  <option value="REGISTERED">Registradas</option>
                  <option value="CANCELLED">Anuladas</option>
                </Select>
              </label>
              <label className="text-xs font-medium text-slate-700">
                Documento soporte
                <Select className="mt-1" value={supportFilter} onChange={(e) => setSupportFilter(e.target.value as typeof supportFilter)}>
                  <option value="all">Todas</option>
                  <option value="with">Con documento soporte</option>
                  <option value="pending">Pendiente, rechazado o sin generar</option>
                </Select>
              </label>
            </>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : filteredPurchases.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {allPurchases.length === 0 ? "Todavía no hay compras registradas." : "Ninguna compra coincide con la búsqueda."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Tipo de transacción</Th>
                <Th>Comprobante</Th>
                <Th>Factura proveedor</Th>
                <Th>Fecha elaboración</Th>
                <Th>Proveedor</Th>
                <Th className="text-right">Valor</Th>
                <Th>Estado</Th>
                <Th>Envío a la DIAN</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {filteredPurchases.map((p) => (
                <TableRow key={p.id}>
                  <Td className="whitespace-nowrap text-slate-700">{transactionType(p)}</Td>
                  <Td className="whitespace-nowrap font-medium text-slate-900">{p.supportDocument?.fullNumber ?? p.externalNumber ?? "—"}</Td>
                  <Td className="whitespace-nowrap">{isSupportDocument(p) && !p.invoiceNumber ? "—" : p.invoiceNumber}</Td>
                  <Td className="whitespace-nowrap tabular-nums text-slate-600">{documentDay(p.createdAt)}</Td>
                  <Td>
                    <div className="font-medium text-slate-900">{supplierName(p.supplierId)}</div>
                    {suppliers.find((s) => s.id === p.supplierId)?.nit && (
                      <div className="text-xs text-slate-600">{suppliers.find((s) => s.id === p.supplierId)?.nit}</div>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">
                    {formatCOP(p.total)}
                    {p.retentionTotal > 0 && <span className="block text-xs text-slate-600">Neto {formatCOP(p.total - p.retentionTotal)}</span>}
                    {p.currency !== "COP" && p.foreignTotal !== null && (
                      <span className="block text-xs text-slate-400">{formatCurrency(p.foreignTotal, p.currency)}</span>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={p.status === "CANCELLED" ? "danger" : "neutral"}>{PURCHASE_STATUS_LABEL[p.status] ?? p.status}</Badge>
                  </Td>
                  <Td>
                    {p.importedFrom ? (
                      <span className="text-xs text-slate-600">{isSupportDocument(p) ? "Enviado desde Siigo" : "Importada de Siigo"}</span>
                    ) : (
                    <SupportDocumentCell
                      purchase={p}
                      supplierIssuesInvoices={suppliers.find((s) => s.id === p.supplierId)?.isObligatedToInvoice ?? true}
                    />
                    )}
                  </Td>
                  <Td className="text-right">
                    <div className="flex justify-end gap-1">
                    {p.supportDocument && (
                      <Button size="sm" variant="secondary" onClick={() => supportPdfMutation.mutate(p.id)}>
                        PDF
                      </Button>
                    )}
                    {canManageElectronic && p.status !== "CANCELLED" && p.supportDocument && (p.supportDocument.status === "REJECTED" || p.supportDocument.status === "GENERATED") && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={supportResubmitMutation.isPending && supportResubmitMutation.variables === p.id}
                        onClick={() => supportResubmitMutation.mutate(p.id)}
                      >
                        Reenviar
                      </Button>
                    )}
                    {p.status === "REGISTERED" && !p.importedFrom && (
                      <Button size="sm" variant="danger" onClick={() => cancelMutation.mutate(p.id)} loading={cancelMutation.isPending}>
                        Cancelar
                      </Button>
                    )}
                    </div>
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isLoading && allPurchases.length > 0 && <ListFooter shown={filteredPurchases.length} total={allPurchases.length} noun="compras" />}
      </Card>
      {(supportPdfMutation.isError || supportResubmitMutation.isError) && (
        <Alert tone="danger" className="mt-3">
          {((supportResubmitMutation.error ?? supportPdfMutation.error) as Error).message}
        </Alert>
      )}
    </div>
  );
}

function AccountsPayableSection({ suppliers }: { suppliers: SupplierRecord[] }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["accounts-payable"], queryFn: () => listAccountsPayable() });
  const [payingId, setPayingId] = useState<string | null>(null);
  const [payForm, setPayForm] = useState({ amount: "", method: "CASH", bankAccountId: "" });
  // Recibo imprimible solo del ultimo abono recien registrado por cada cuenta -- no hay un
  // historial de pagos en esta pantalla, asi que "imprimir" solo tiene sentido justo despues de
  // pagar (mismo patron que "Imprimir tirilla" en el POS tras completar una venta).
  const [lastPaymentByAccountPayable, setLastPaymentByAccountPayable] = useState<Record<string, string>>({});

  const payMutation = useMutation({
    mutationFn: (id: string) => registerSupplierPayment(id, { amount: Number(payForm.amount), method: payForm.method, bankAccountId: payForm.method === "CASH" ? undefined : payForm.bankAccountId || undefined }),
    onSuccess: (result, accountPayableId) => {
      queryClient.invalidateQueries({ queryKey: ["accounts-payable"] });
      setPayingId(null);
      setPayForm({ amount: "", method: "CASH", bankAccountId: "" });
      setLastPaymentByAccountPayable((prev) => ({ ...prev, [accountPayableId]: result.payment.id }));
    },
  });
  const printMutation = useMutation({ mutationFn: printSupplierPaymentPdf });
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Por defecto solo lo que se debe: lo pagado y anulado queda a un clic (quitando la etiqueta).
  const [statusFilter, setStatusFilter] = useState<"open" | "overdue" | "PAID" | "all">("open");

  function supplierName(id: string): string {
    return suppliers.find((s) => s.id === id)?.name ?? id;
  }

  const today = todayStr();
  const isOpen = (ap: AccountPayableRecord) => ap.status !== "PAID" && ap.status !== "CANCELLED";
  const isOverdue = (ap: AccountPayableRecord) => isOpen(ap) && ap.dueDate.slice(0, 10) < today;
  const allPayables = data?.data ?? [];
  const openPayables = allPayables.filter(isOpen);
  const totalOwed = openPayables.reduce((sum, ap) => sum + ap.balance, 0);
  const overdueTotal = openPayables.filter(isOverdue).reduce((sum, ap) => sum + ap.balance, 0);
  const term = search.trim().toLowerCase();
  const filtered = allPayables.filter((ap) => {
    if (term) {
      const supplier = suppliers.find((s) => s.id === ap.supplierId);
      if (!`${supplier?.name ?? ""} ${supplier?.nit ?? ""}`.toLowerCase().includes(term)) return false;
    }
    if (statusFilter === "open") return isOpen(ap);
    if (statusFilter === "overdue") return isOverdue(ap);
    if (statusFilter === "PAID") return ap.status === "PAID";
    return true;
  });
  const STATUS_FILTER_LABEL = { open: "Pendientes de pago", overdue: "Vencidas", PAID: "Pagadas", all: "" };
  const activeFilters: ActiveFilter[] =
    statusFilter === "all" ? [] : [{ label: `Estado: ${STATUS_FILTER_LABEL[statusFilter]}`, onRemove: () => setStatusFilter("all") }];

  function exportPayables() {
    const rows: unknown[][] = [
      ["Proveedor", "NIT", "Valor original", "Saldo", "Vencimiento", "Estado"],
      ...filtered.map((ap) => {
        const supplier = suppliers.find((s) => s.id === ap.supplierId);
        return [supplier?.name ?? "", supplier?.nit ?? "", ap.amount, ap.balance, ap.dueDate.slice(0, 10), isOverdue(ap) ? "Vencida" : ACCOUNT_PAYABLE_STATUS_LABEL[ap.status] ?? ap.status];
      }),
    ];
    return downloadWorkbook("cuentas-por-pagar.xlsx", "Cuentas por pagar", rows, [36, 14, 15, 15, 12, 14]);
  }

  return (
    <div className="mb-6">
    <PageHeader
      title="Cuentas por pagar"
      subtitle={
        <>
          Se debe {formatCOP(totalOwed)} a proveedores
          {overdueTotal > 0 && <span className="font-medium text-danger-700"> · {formatCOP(overdueTotal)} vencido</span>}
        </>
      }
      actions={
        <Button variant="secondary" onClick={() => void exportPayables()} disabled={filtered.length === 0}>
          <Download size={16} className="text-success-700" aria-hidden="true" />
          Descargar Excel
        </Button>
      }
    />
    <Card noPadding>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Buscar por proveedor o NIT…"
        activeFilters={activeFilters}
        filtersOpen={filtersOpen}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        filters={
          <label className="text-xs font-medium text-slate-700">
            Estado
            <Select className="mt-1" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="open">Pendientes de pago</option>
              <option value="overdue">Vencidas</option>
              <option value="PAID">Pagadas</option>
              <option value="all">Todas</option>
            </Select>
          </label>
        }
      />
      {isLoading ? (
        <Spinner />
      ) : filtered.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-slate-600">
          {allPayables.length === 0 ? "No hay cuentas por pagar." : "Ninguna cuenta por pagar coincide con el filtro."}
        </p>
      ) : (
        <Table>
          <TableHead>
            <tr>
              <Th>Proveedor</Th>
              <Th className="text-right">Valor original</Th>
              <Th className="text-right">Saldo</Th>
              <Th>Vencimiento</Th>
              <Th>Estado</Th>
              <Th className="text-right">Acciones</Th>
            </tr>
          </TableHead>
          <TableBody>
            {filtered.map((ap) => {
              const lastPaymentId = lastPaymentByAccountPayable[ap.id];
              return (
              <TableRow key={ap.id}>
                <Td className="font-medium text-slate-900">{supplierName(ap.supplierId)}</Td>
                <Td className="text-right tabular-nums">{formatCOP(ap.amount)}</Td>
                <Td className="text-right font-medium tabular-nums text-slate-900">{formatCOP(ap.balance)}</Td>
                <Td className={`tabular-nums ${isOverdue(ap) ? "font-medium text-danger-700" : ""}`}>{ap.dueDate.slice(0, 10)}</Td>
                <Td>
                  {isOverdue(ap) ? (
                    <Badge tone="danger">Vencida</Badge>
                  ) : (
                  <Badge tone={ap.status === "PAID" ? "success" : ap.status === "CANCELLED" ? "danger" : ap.status === "PARTIAL" ? "info" : "warning"}>
                    {ACCOUNT_PAYABLE_STATUS_LABEL[ap.status] ?? ap.status}
                  </Badge>
                  )}
                </Td>
                <Td className="text-right">
                  {ap.status !== "PAID" && ap.status !== "CANCELLED" && payingId !== ap.id && (
                    <Button size="sm" variant="secondary" onClick={() => setPayingId(ap.id)}>
                      Abonar
                    </Button>
                  )}
                  {payingId === ap.id && (
                    <span className="inline-flex items-center gap-2">
                      <Input
                        type="number"
                        className="w-24"
                        placeholder="Monto"
                        value={payForm.amount}
                        onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                      />
                      <Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                        <option value="CASH">Efectivo</option>
                        <option value="CARD">Tarjeta</option>
                        <option value="TRANSFER">Transferencia</option>
                      </Select>
                      <BankAccountSelect method={payForm.method} value={payForm.bankAccountId} onChange={(bankAccountId) => setPayForm({ ...payForm, bankAccountId })} />
                      <Button size="sm" disabled={!payForm.amount} loading={payMutation.isPending} onClick={() => payMutation.mutate(ap.id)}>
                        Confirmar
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setPayingId(null)}>
                        Cancelar
                      </Button>
                    </span>
                  )}
                  {lastPaymentId && (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="ml-2"
                      onClick={() => printMutation.mutate(lastPaymentId)}
                      loading={printMutation.isPending && printMutation.variables === lastPaymentId}
                    >
                      Imprimir recibo
                    </Button>
                  )}
                </Td>
              </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {!isLoading && allPayables.length > 0 && <ListFooter shown={filtered.length} total={allPayables.length} noun="cuentas por pagar" />}
    </Card>
    </div>
  );
}

type Section = "suppliers" | "purchases" | "events" | "payable" | "supports";

const SUPPLIER_SECTIONS: Section[] = ["suppliers", "purchases", "events", "payable", "supports"];

export function SuppliersPage({ initialSection = "suppliers" }: { initialSection?: Section }) {
  // ?tab=purchases|payable abre esa pestana (enlaces desde Reportes y "+ Crear").
  const [params] = useSearchParams();
  const tabParam = params.get("tab") as Section | null;
  const [section, setSection] = useState<Section>(tabParam && SUPPLIER_SECTIONS.includes(tabParam) ? tabParam : initialSection);
  const { data: suppliers } = useQuery({ queryKey: ["suppliers"], queryFn: () => listSuppliers() });

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Compras y gastos</h1>
      {/* Mismos nombres que Siigo (Compras y gastos): quien viene de alla encuentra todo donde lo dejo. */}
      <ModuleTabs
        label="Compras y gastos"
        value={section}
        onChange={setSection}
        tabs={[
          { value: "purchases", label: "Documentos de compras y gastos" },
          { value: "events", label: "Registro de eventos" },
          { value: "suppliers", label: "Proveedores" },
          { value: "supports", label: "Soporte por legalizar" },
          { value: "payable", label: "Cuentas por pagar" },
        ]}
      />

      {section === "suppliers" && <SuppliersSection />}
      {section === "purchases" && <PurchasesSection suppliers={suppliers?.data ?? []} openForm={initialSection === "purchases"} />}
      {section === "events" && <RadianEventsSection suppliers={suppliers?.data ?? []} />}
      {section === "supports" && <PendingSupportsSection />}
      {section === "payable" && (
        <>
          <AccountsPayableSection suppliers={suppliers?.data ?? []} />
          <PaymentHistoryCard
            title="Historial de pagos a proveedores"
            queryKey="supplier-payments"
            partyLabel="Proveedor"
            fetchPayments={listSupplierPayments}
            printPayment={printSupplierPaymentPdf}
          />
        </>
      )}
    </AppLayout>
  );
}

const SUPPORT_DOCUMENT_STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" }> = {
  ACCEPTED: { label: "Aceptado DIAN", tone: "success" },
  REJECTED: { label: "Rechazado", tone: "danger" },
};

/** Estado del documento soporte de una compra (solo aplica a proveedores no obligados a facturar). */
function SupportDocumentCell({ purchase, supplierIssuesInvoices }: { purchase: PurchaseRecord; supplierIssuesInvoices: boolean }) {
  const doc = purchase.supportDocument;
  if (!doc) {
    // Proveedor que no factura y sin documento: no salio (casi siempre falta el rango de documento soporte en Factus).
    return supplierIssuesInvoices || purchase.status === "CANCELLED" ? (
      <span className="text-xs text-slate-400">—</span>
    ) : (
      <span className="text-xs text-danger-600" title="Revise que la empresa tenga activo en Factus el rango de numeración de documento soporte">
        No se generó
      </span>
    );
  }
  const status = SUPPORT_DOCUMENT_STATUS[doc.status] ?? { label: "Pendiente", tone: "warning" as const };
  return (
    <div>
      <span className="mr-1 text-xs font-medium text-slate-700">{doc.fullNumber}</span>
      <Badge tone={status.tone}>{status.label}</Badge>
      {doc.status === "REJECTED" && doc.rejectionReason && <p className="mt-1 max-w-xs text-xs text-danger-700">Motivo: {doc.rejectionReason}</p>}
    </div>
  );
}
