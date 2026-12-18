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
        <Card title="Nuevo cliente" className="mb-6" actions={<Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cerrar</Button>}>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Select value={form.documentType} onChange={(e) => setForm({ ...form, documentType: e.target.value })}>
              <option value="CC">Cédula de ciudadanía</option>
              <option value="NIT">NIT</option>
              <option value="CE">Cédula de extranjería</option>
              <option value="PASSPORT">Pasaporte</option>
            </Select>
            <div>
              <Input
                placeholder={form.documentType === "NIT" ? "NIT (sin dígito de verificación)" : "Número de documento"}
                value={form.documentNumber}
                onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
                required
              />
              <NitCheckDigitHint value={form.documentNumber} documentType={form.documentType} />
            </div>
            <Input
              placeholder="Nombre"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
            <Input placeholder="Correo principal (le llega la factura)" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <div className="col-span-2">
              <Input
                placeholder="Otros correos que reciben copia (pagaduría, contador...), separados por comas"
                value={form.additionalEmails}
                onChange={(e) => setForm({ ...form, additionalEmails: e.target.value })}
              />
            </div>
            <Input placeholder="Telefono" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Input
              placeholder="Direccion"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
            <Input
              placeholder="Cupo de credito"
              type="number"
              value={form.creditLimit}
              onChange={(e) => setForm({ ...form, creditLimit: e.target.value })}
            />
            <div className="col-span-2">
              <MunicipalitySelect
                label=""
                value={form.municipalityCode}
                onChange={(m) => setForm({ ...form, municipalityCode: m?.code ?? "" })}
                hint={form.documentType === "NIT" ? "Obligatorio para facturarle electrónicamente a una empresa (NIT)." : undefined}
              />
            </div>
            <Select value={form.priceListId} onChange={(e) => setForm({ ...form, priceListId: e.target.value })}>
              <option value="">Sin lista de precios (precio base)</option>
              {activePriceLists.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.name}
                </option>
              ))}
            </Select>
            <div className="col-span-2 rounded-lg border border-slate-200 p-3 sm:col-span-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Datos tributarios para la factura electrónica (según el RUT del cliente)</p>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-slate-300"
                  checked={form.ivaResponsible}
                  onChange={(e) => setForm({ ...form, ivaResponsible: e.target.checked })}
                />
                Responsable de IVA
              </label>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {RESPONSIBILITIES.map((r) => (
                  <label key={r.code} className="flex items-center gap-2 text-sm text-slate-700">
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
                    {r.label} ({r.code})
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">Si no aplica ninguna, se informa "No responsable" (R-99-PN).</p>
            </div>
            <Button type="submit" loading={createMutation.isPending}>
              Crear
            </Button>
          </form>
          {createMutation.isError && (
            <Alert tone="danger" className="mt-2">
              {(createMutation.error as Error).message}
            </Alert>
          )}
        </Card>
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
