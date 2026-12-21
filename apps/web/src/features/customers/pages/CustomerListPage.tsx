import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { NitCheckDigitHint } from "../../../components/ui/NitCheckDigitHint";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { MunicipalitySelect } from "../../../components/ui/MunicipalitySelect";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { Download, Plus } from "lucide-react";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { ThirdPartyStatementDrawer } from "../../accounting/components/ThirdPartyStatementDrawer";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { createCustomer, listCustomers, updateCustomerPriceList, type CustomerRecord } from "../api/customer.api";
import { listPriceLists } from "../../inventory/api/price-list.api";
import { parseEmailList } from "../../../lib/email-list";

// Responsabilidades fiscales del comprador que van en la factura electronica (RUT, casilla 53).
const RESPONSIBILITIES = [
  { code: "O-13", label: "Gran contribuyente" },
  { code: "O-15", label: "Autorretenedor" },
  { code: "O-23", label: "Agente de retención de IVA" },
  { code: "O-47", label: "Régimen simple" },
];

const EMPTY_FORM = {
  documentType: "CC",
  ivaResponsible: false,
  responsibilities: [] as string[],
  documentNumber: "",
  name: "",
  email: "",
  additionalEmails: "",
  phone: "",
  address: "",
  creditLimit: "",
  priceListId: "",
  municipalityCode: "",
};

export function CustomerListPage() {
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => s.hasPermission("customer.manage"));

  // Se trae la lista completa una vez y se filtra en el navegador (antes se pedia al servidor en
  // cada tecla): asi el buscador, los filtros y el Excel trabajan sobre lo mismo.
  const { data, isLoading } = useQuery({ queryKey: ["customers", ""], queryFn: () => listCustomers() });
  const [search, setSearch] = useState("");
  // "+ Crear > Cliente" llega con ?new=1: el formulario arranca abierto.
  const [searchParams, setSearchParams] = useSearchParams();
  const [showForm, setShowForm] = useState(searchParams.get("new") === "1");
  // Tambien si ya se estaba en esta pantalla (la ruta no cambia, el componente no se vuelve a montar).
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowForm(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);
  const [onlyWithoutMunicipality, setOnlyWithoutMunicipality] = useState(false);
  const [statementFor, setStatementFor] = useState<CustomerRecord | null>(null);

  const { data: priceLists } = useQuery({ queryKey: ["price-lists"], queryFn: listPriceLists });
  const activePriceLists = priceLists?.data.filter((pl) => pl.isActive) ?? [];

  const [form, setForm] = useState(EMPTY_FORM);
  const createMutation = useMutation({
    mutationFn: () =>
      createCustomer({
        documentType: form.documentType,
        documentNumber: form.documentNumber,
        name: form.name,
        email: form.email || undefined,
        additionalEmails: parseEmailList(form.additionalEmails).length > 0 ? parseEmailList(form.additionalEmails) : undefined,
        phone: form.phone || undefined,
        address: form.address || undefined,
        creditLimit: form.creditLimit ? Number(form.creditLimit) : undefined,
        priceListId: form.priceListId || undefined,
        municipalityCode: form.municipalityCode || undefined,
        dianTaxRegimeId: form.ivaResponsible ? "01" : "ZZ",
        dianTaxLevelId: form.responsibilities.length > 0 ? form.responsibilities.join(",") : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      setForm(EMPTY_FORM);
      setShowForm(false);
    },
  });

  const customerBlockReason = !form.documentNumber.trim()
    ? "Escriba el número de identificación."
    : !form.name.trim()
      ? "Escriba el nombre."
      : null;

  const priceListMutation = useMutation({
    mutationFn: ({ id, priceListId }: { id: string; priceListId: string | null }) =>
      updateCustomerPriceList(id, priceListId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["customers"] }),
  });

  const all = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = all.filter((c) => {
    if (term) {
      const haystack = `${c.name} ${c.documentNumber} ${c.email ?? ""}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }
    if (statusFilter === "active" && !c.isActive) return false;
    if (statusFilter === "inactive" && c.isActive) return false;
    if (onlyWithBalance && c.currentBalance <= 0) return false;
    if (onlyWithoutMunicipality && c.municipalityCode) return false;
    return true;
  });
  const priceListName = (id: string | null) => activePriceLists.find((pl) => pl.id === id)?.name ?? "Precio base";
  const activeFilters: ActiveFilter[] = [];
  if (statusFilter !== "all") {
    activeFilters.push({ label: statusFilter === "active" ? "Estado: Activos" : "Estado: Inactivos", onRemove: () => setStatusFilter("all") });
  }
  if (onlyWithBalance) activeFilters.push({ label: "Con saldo por cobrar", onRemove: () => setOnlyWithBalance(false) });
  if (onlyWithoutMunicipality) activeFilters.push({ label: "Sin municipio", onRemove: () => setOnlyWithoutMunicipality(false) });

  function exportCustomers() {
    const rows: unknown[][] = [
      ["Tipo doc.", "Documento", "Nombre", "Correo", "Otros correos", "Municipio (DANE)", "Cupo de crédito", "Saldo actual", "Lista de precios", "Estado"],
      ...filtered.map((c) => [
        c.documentType,
        c.documentNumber,
        c.name,
        c.email ?? "",
        c.additionalEmails.join(", "),
        c.municipalityCode ?? "",
        c.creditLimit,
        c.currentBalance,
        priceListName(c.priceListId),
        c.isActive ? "Activo" : "Inactivo",
      ]),
    ];
    return downloadWorkbook("clientes.xlsx", "Clientes", rows, [9, 14, 38, 28, 30, 14, 14, 14, 18, 9]);
  }

  return (
    <AppLayout>
      <PageHeader
        title="Clientes"
        subtitle={`${all.length} clientes · ${all.filter((c) => c.currentBalance > 0).length} con saldo por cobrar`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportCustomers()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            {canManage && (
              <Button onClick={() => setShowForm((v) => !v)}>
                <Plus size={16} aria-hidden="true" />
                Nuevo cliente
              </Button>
            )}
          </>
        }
      />

      {canManage && showForm && (
        // Presentacion como el «Crear un tercero» de Siigo: titulo, campos con nombre y * en los
        // obligatorios, bloques de datos basicos / facturacion electronica, y Cancelar/Guardar a la vista.
        <form
          className="mb-6"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Card>
            <div className="mb-5 border-b border-slate-200 pb-4">
              <h2 className="text-2xl font-light text-brand-600">Nuevo cliente</h2>
              <p className="mt-1 text-xs text-slate-500">
                Los campos marcados con <span className="text-danger-600">*</span> son obligatorios.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Datos básicos</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Select label="Tipo de identificación *" value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>
                    <option value="CC">Cédula de ciudadanía</option>
                    <option value="NIT">NIT</option>
                    <option value="CE">Cédula de extranjería</option>
                    <option value="PASSPORT">Pasaporte</option>
                  </Select>
                  <div>
                    <Input
                      label={form.documentType === "NIT" ? "NIT (sin dígito de verificación) *" : "Número de identificación *"}
                      inputMode={form.documentType === "PASSPORT" ? undefined : "numeric"}
                      value={form.documentNumber}
                      onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
                      required
                    />
                    <NitCheckDigitHint value={form.documentNumber} documentType={form.documentType} />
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
                    <MunicipalitySelect
                      value={form.municipalityCode}
                      onChange={(m) => setForm({ ...form, municipalityCode: m?.code ?? "" })}
                      hint={form.documentType === "NIT" ? "Obligatorio para facturarle electrónicamente a una empresa (NIT)." : undefined}
                    />
                  </div>
                  <Input label="Dirección" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  <Input label="Teléfono o celular" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Datos para facturación electrónica</h3>
                <div className="space-y-3">
                  <Input
                    label="Correo electrónico (le llega la factura)"
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                  />
                  <Input
                    label="Otros correos que reciben copia"
                    placeholder="pagaduría, contador..., separados por comas"
                    value={form.additionalEmails}
                    onChange={(e) => setForm({ ...form, additionalEmails: e.target.value })}
                  />
                  <div>
                    <p className="mb-1 text-sm font-medium text-slate-700">Responsabilidad fiscal</p>
                    <p className="mb-2 text-xs text-slate-500">Verifique en el RUT del cliente (casilla 53). Si no aplica ninguna, se informa R-99-PN «No responsable».</p>
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                      <label className="flex items-center gap-3 px-3 py-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-slate-300"
                          checked={form.ivaResponsible}
                          onChange={(e) => setForm({ ...form, ivaResponsible: e.target.checked })}
                        />
                        <span className="w-14 font-semibold text-slate-600">IVA</span>
                        Responsable de IVA
                      </label>
                      {RESPONSIBILITIES.map((r) => (
                        <label key={r.code} className="flex items-center gap-3 px-3 py-2 text-sm text-slate-700">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-slate-300"
                            checked={form.responsibilities.includes(r.code)}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                responsibilities: e.target.checked
                                  ? [...form.responsibilities, r.code]
                                  : form.responsibilities.filter((c) => c !== r.code),
                              })
                            }
                          />
                          <span className="w-14 font-semibold text-slate-600">{r.code}</span>
                          {r.label}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 p-4 lg:col-span-2">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Condiciones comerciales</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Input
                    label="Cupo de crédito"
                    type="number"
                    min={0}
                    placeholder="Sin cupo"
                    value={form.creditLimit}
                    onChange={(e) => setForm({ ...form, creditLimit: e.target.value })}
                  />
                  <Select label="Lista de precios" value={form.priceListId} onChange={(e) => setForm({ ...form, priceListId: e.target.value })}>
                    <option value="">Precio base</option>
                    {activePriceLists.map((pl) => (
                      <option key={pl.id} value={pl.id}>
                        {pl.name}
                      </option>
                    ))}
                  </Select>
                </div>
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
              {customerBlockReason && <span className="text-xs text-warning-600">{customerBlockReason}</span>}
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                Cancelar
              </Button>
              <Button type="submit" loading={createMutation.isPending} disabled={customerBlockReason !== null}>
                Guardar cliente
              </Button>
            </div>
          </div>
        </form>
      )}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={setSearch}
          placeholder="Buscar por nombre, documento o correo…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <label className="text-xs font-medium text-slate-700">
                Estado
                <Select className="mt-1" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
                  <option value="all">Todos</option>
                  <option value="active">Activos</option>
                  <option value="inactive">Inactivos</option>
                </Select>
              </label>
              <label className="flex h-10 items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={onlyWithBalance} onChange={(e) => setOnlyWithBalance(e.target.checked)} />
                Solo con saldo por cobrar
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
            {all.length === 0 ? "Todavía no hay clientes." : "Ningún cliente coincide con la búsqueda."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Documento</Th>
                <Th>Cliente</Th>
                <Th>Municipio</Th>
                <Th className="text-right">Cupo de crédito</Th>
                <Th className="text-right">Saldo actual</Th>
                <Th>Lista de precios</Th>
                <Th>Estado</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {filtered.map((c) => (
                <TableRow key={c.id}>
                  <Td className="whitespace-nowrap tabular-nums text-slate-600">
                    {c.documentType} {c.documentNumber}
                  </Td>
                  <Td>
                    <div className="font-medium text-slate-900">{c.name}</div>
                    {(c.email || c.additionalEmails.length > 0) && (
                      <div className="text-xs text-slate-600">{[c.email, ...c.additionalEmails].filter(Boolean).join(", ")}</div>
                    )}
                  </Td>
                  <Td>
                    {c.municipalityCode ?? (c.documentType === "NIT" ? <Badge tone="warning">Sin asignar</Badge> : <span className="text-slate-400">—</span>)}
                  </Td>
                  <Td className="text-right tabular-nums">{c.creditLimit > 0 ? formatCOP(c.creditLimit) : <span className="text-slate-400">—</span>}</Td>
                  <Td
                    className={`text-right tabular-nums ${
                      c.creditLimit > 0 && c.currentBalance > c.creditLimit ? "font-semibold text-danger-700" : c.currentBalance > 0 ? "font-medium text-slate-900" : ""
                    }`}
                    title={c.creditLimit > 0 && c.currentBalance > c.creditLimit ? "Supera el cupo de crédito" : undefined}
                  >
                    {formatCOP(c.currentBalance)}
                  </Td>
                  <Td>
                    {canManage ? (
                      <Select
                        className="min-w-[140px] text-xs"
                        value={c.priceListId ?? ""}
                        disabled={priceListMutation.isPending}
                        onChange={(e) => priceListMutation.mutate({ id: c.id, priceListId: e.target.value || null })}
                      >
                        <option value="">Precio base</option>
                        {activePriceLists.map((pl) => (
                          <option key={pl.id} value={pl.id}>
                            {pl.name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      priceListName(c.priceListId)
                    )}
                  </Td>
                  <Td>
                    <Badge tone={c.isActive ? "success" : "neutral"}>{c.isActive ? "Activo" : "Inactivo"}</Badge>
                  </Td>
                  <Td className="text-right">
                    <Button size="sm" variant="ghost" className="whitespace-nowrap !bg-brand-50 !text-brand-700 hover:!bg-brand-100" onClick={() => setStatementFor(c)}>
                      Estado de cuenta
                    </Button>
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {!isLoading && all.length > 0 && <ListFooter shown={filtered.length} total={all.length} noun="clientes" />}
      </Card>
      <ThirdPartyStatementDrawer
        party={statementFor && { name: statementFor.name, documentType: statementFor.documentType, document: statementFor.documentNumber }}
        onClose={() => setStatementFor(null)}
      />
    </AppLayout>
  );
}
