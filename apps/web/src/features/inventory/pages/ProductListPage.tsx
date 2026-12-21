import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, Plus, Upload } from "lucide-react";
import { ModuleTabs } from "../../../components/ui/ModuleTabs";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { useConfirm } from "../../../components/ui/ConfirmDialog";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP, round2 } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { addProductPhoto, createProduct, deleteProduct, listProducts, updateProduct, updateProductBarcode, updateProductPrice } from "../api/product.api";
import {
  createPriceList,
  deactivatePriceList,
  listPriceLists,
  listProductPrices,
  removeProductPrice,
  setProductPrice,
  updatePriceList,
} from "../api/price-list.api";
import { listCategories } from "../api/category.api";
import { listBrands } from "../api/brand.api";
import { CategoriesSection } from "../components/CategoriesSection";
import { BrandsSection } from "../components/BrandsSection";
import { BranchStockSection } from "../components/BranchStockSection";
import { StockMovementsSection } from "../components/StockMovementsSection";
import { KardexSection } from "../components/KardexSection";
import { StockAlertsSection } from "../components/StockAlertsSection";
import { InventoryValuationSection } from "../components/InventoryValuationSection";
import { ProfitabilitySection } from "../components/ProfitabilitySection";
import { NewProductPhotosPicker, ProductPhotoCell } from "../components/ProductPhoto";
import { ProductImportCard } from "../components/ProductImportCard";

const PAGE_SIZE = 100;

function ProductsSection() {
  const queryClient = useQueryClient();
  const canManagePrice = useAuthStore((s) => s.hasPermission("product.price.update"));
  const canDelete = useAuthStore((s) => s.hasPermission("product.delete"));
  const canCreate = useAuthStore((s) => s.hasPermission("product.create"));
  const canUpdate = useAuthStore((s) => s.hasPermission("product.update"));
  const canUpdateBarcode = useAuthStore((s) => s.hasPermission("product.barcode.update"));

  const { data, isLoading } = useQuery({ queryKey: ["products"], queryFn: () => listProducts() });
  // Formulario e importador detras de botones (el formulario abre con ?new=1 desde "+ Crear").
  const [searchParams, setSearchParams] = useSearchParams();
  const [showForm, setShowForm] = useState(searchParams.get("new") === "1");
  const [showImport, setShowImport] = useState(false);
  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowForm(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [confirmDialog, confirm] = useConfirm();
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [missingFilter, setMissingFilter] = useState<"" | "photo" | "barcode" | "category" | "location">("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { data: categories } = useQuery({ queryKey: ["categories"], queryFn: listCategories });
  const { data: brands } = useQuery({ queryKey: ["brands"], queryFn: listBrands });

  const EMPTY_PRODUCT = { sku: "", name: "", currentPrice: "", currentCost: "", barcode: "", categoryId: "", brandId: "", location: "", taxRate: "19", priceIncludesTax: false, initialStock: "", minStock: "" };
  const [form, setForm] = useState(EMPTY_PRODUCT);
  // El precio se guarda antes de IVA (el POS y las facturas le suman el IVA): si lo escribieron con IVA, se le quita.
  const basePrice = form.priceIncludesTax ? round2((Number(form.currentPrice) || 0) / (1 + Number(form.taxRate) / 100)) : Number(form.currentPrice) || 0;
  const productBlockReason = !form.sku.trim()
    ? "Escriba el código del producto."
    : !form.name.trim()
      ? "Escriba el nombre."
      : form.currentCost === ""
        ? "Escriba el costo (0 si no aplica)."
        : form.currentPrice === ""
          ? "Escriba el precio de venta."
          : null;
  const [newPhotos, setNewPhotos] = useState<string[]>([]);
  const [photoWarning, setPhotoWarning] = useState<string | null>(null);
  const createMutation = useMutation({
    mutationFn: async () => {
      const product = await createProduct({
        sku: form.sku,
        name: form.name,
        currentPrice: basePrice,
        currentCost: Number(form.currentCost),
        barcode: form.barcode || undefined,
        location: form.location || undefined,
        categoryId: form.categoryId || undefined,
        brandId: form.brandId || undefined,
        unit: "UN",
        taxRate: Number(form.taxRate),
        initialStock: Number(form.initialStock) || 0,
        minStock: Number(form.minStock) || 0,
        maxStock: 0,
      });
      // El producto ya quedo creado: si una foto falla no se pierde el producto, solo se avisa
      let failed = 0;
      for (const photo of newPhotos) await addProductPhoto(product.id, photo).catch(() => failed++);
      return { failed };
    },
    onSuccess: ({ failed }) => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      if (!failed) setShowForm(false);
      setForm(EMPTY_PRODUCT);
      setNewPhotos([]);
      setPhotoWarning(
        failed ? `El producto se creo, pero ${failed === 1 ? "una foto no se pudo subir" : `${failed} fotos no se pudieron subir`}. Toque la foto en la lista para intentarlo de nuevo.` : null
      );
    },
  });

  const priceMutation = useMutation({
    mutationFn: ({ id, price }: { id: string; price: number }) => updateProductPrice(id, price),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["products"] }),
  });

  const categoryBrandMutation = useMutation({
    mutationFn: ({ id, categoryId, brandId, location }: { id: string; categoryId?: string | null; brandId?: string | null; location?: string | null }) =>
      updateProduct(id, { categoryId, brandId, location }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["products"] }),
  });

  const [barcodeDraft, setBarcodeDraft] = useState<Record<string, string>>({});
  const barcodeMutation = useMutation({
    mutationFn: ({ id, code }: { id: string; code: string }) => updateProductBarcode(id, code),
    onSuccess: (_, { id }) => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      setBarcodeDraft((prev) => ({ ...prev, [id]: "" }));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteProduct(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["products"] }),
  });

  function categoryName(categoryId: string | null) {
    return categories?.data.find((c) => c.id === categoryId)?.name ?? "-";
  }
  function brandName(brandId: string | null) {
    return brands?.data.find((b) => b.id === brandId)?.name ?? "-";
  }

  const all = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = all.filter((p) => {
    if (term && !`${p.sku} ${p.name} ${p.barcodes.join(" ")} ${p.location ?? ""}`.toLowerCase().includes(term)) return false;
    if (categoryFilter && p.categoryId !== categoryFilter) return false;
    if (brandFilter && p.brandId !== brandFilter) return false;
    if (missingFilter === "photo" && p.photoPath) return false;
    if (missingFilter === "barcode" && p.barcodes.length > 0) return false;
    if (missingFilter === "category" && p.categoryId) return false;
    if (missingFilter === "location" && p.location) return false;
    return true;
  });
  // Catalogos grandes: cada fila tiene campos editables, asi que se pinta por tandas.
  const visible = filtered.slice(0, limit);
  const MISSING_LABEL = { photo: "Sin foto", barcode: "Sin código de barras", category: "Sin categoría", location: "Sin ubicación" };
  const activeFilters: ActiveFilter[] = [];
  if (categoryFilter) activeFilters.push({ label: `Categoría: ${categoryName(categoryFilter)}`, onRemove: () => setCategoryFilter("") });
  if (brandFilter) activeFilters.push({ label: `Marca: ${brandName(brandFilter)}`, onRemove: () => setBrandFilter("") });
  if (missingFilter) activeFilters.push({ label: MISSING_LABEL[missingFilter], onRemove: () => setMissingFilter("") });

  function marginPercent(p: { currentPrice: number; currentCost: number }): number | null {
    return p.currentPrice > 0 ? Math.round(((p.currentPrice - p.currentCost) / p.currentPrice) * 100) : null;
  }

  function exportProducts() {
    const rows: unknown[][] = [
      ["SKU", "Nombre", "Categoría", "Marca", "Ubicación", "Precio", "Costo", "Margen %", "IVA %", "Códigos de barras"],
      ...filtered.map((p) => [
        p.sku,
        p.name,
        p.categoryId ? categoryName(p.categoryId) : "",
        p.brandId ? brandName(p.brandId) : "",
        p.location ?? "",
        p.currentPrice,
        p.currentCost,
        marginPercent(p) ?? "",
        p.taxRate,
        p.barcodes.join(", "),
      ]),
    ];
    return downloadWorkbook("productos.xlsx", "Productos", rows, [14, 40, 18, 16, 20, 14, 14, 10, 8, 28]);
  }

  async function confirmDelete(p: { id: string; name: string }) {
    const ok = await confirm({
      title: `¿Eliminar "${p.name}"?`,
      message: "El producto deja de aparecer en el catálogo, el punto de venta y las cotizaciones. Las ventas y movimientos ya registrados no cambian.",
      confirmLabel: "Eliminar producto",
      tone: "danger",
    });
    if (ok) deleteMutation.mutate(p.id);
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <PageHeader
        title="Productos"
        subtitle={`${all.length} productos en el catálogo`}
        actions={
          <>
            <Button variant="secondary" onClick={() => void exportProducts()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
            {canCreate && (
              <Button variant="secondary" onClick={() => setShowImport((v) => !v)}>
                <Upload size={16} aria-hidden="true" />
                Importar
              </Button>
            )}
            {canCreate && (
              <Button onClick={() => setShowForm((v) => !v)}>
                <Plus size={16} aria-hidden="true" />
                Nuevo producto
              </Button>
            )}
          </>
        }
      />
      {canCreate && showImport && <ProductImportCard defaultOpen onClose={() => setShowImport(false)} />}

      {canCreate && showForm && (
        // Presentacion como la «Creacion de producto» de Siigo: titulo, campos con nombre y * en los
        // obligatorios, bloques Datos generales / Precio e impuestos / Inventario, y Cancelar/Guardar a la vista.
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Card>
            <div className="mb-5 border-b border-slate-200 pb-4">
              <h2 className="text-2xl font-light text-brand-600">Nuevo producto</h2>
              <p className="mt-1 text-xs text-slate-500">
                Los campos marcados con <span className="text-danger-600">*</span> son obligatorios.
              </p>
            </div>
            <div className="space-y-5">
              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Datos generales</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <Input label="Código del producto (SKU) *" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} required />
                  <div className="lg:col-span-2">
                    <Input label="Nombre del producto *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                  </div>
                  <Select label="Categoría" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                    <option value="">Sin categoría</option>
                    {categories?.data.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                  <Select label="Marca" value={form.brandId} onChange={(e) => setForm({ ...form, brandId: e.target.value })}>
                    <option value="">Sin marca</option>
                    {brands?.data.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                  <Input label="Código de barras" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
                  <Input
                    label="Ubicación en la tienda o bodega"
                    placeholder="ej. Pasillo 3 - Estante B"
                    title="El vendedor la ve al facturar"
                    maxLength={60}
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                  />
                </div>
              </section>

              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Precio e impuestos</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Select label="IVA *" value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: e.target.value })}>
                    <option value="19">IVA 19 %</option>
                    <option value="5">IVA 5 %</option>
                    <option value="0">Sin IVA (0 %, exento o excluido)</option>
                  </Select>
                  <Input
                    label="Costo unitario *"
                    type="number"
                    min={0}
                    step="any"
                    value={form.currentCost}
                    onChange={(e) => setForm({ ...form, currentCost: e.target.value })}
                    required
                  />
                  <Input
                    label={form.priceIncludesTax ? "Precio de venta con IVA *" : "Precio de venta antes de IVA *"}
                    type="number"
                    min={0}
                    step="any"
                    value={form.currentPrice}
                    onChange={(e) => setForm({ ...form, currentPrice: e.target.value })}
                    required
                  />
                  <label className="flex items-center gap-2 self-end pb-2.5 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300"
                      checked={form.priceIncludesTax}
                      onChange={(e) => setForm({ ...form, priceIncludesTax: e.target.checked })}
                    />
                    El precio que escribí incluye IVA
                  </label>
                </div>
                {Number(form.currentPrice) > 0 && (
                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
                    <span>
                      Precio antes de IVA: <b className="text-slate-900">{formatCOP(basePrice)}</b>
                    </span>
                    <span>
                      Precio con IVA: <b className="text-slate-900">{formatCOP(round2(basePrice * (1 + Number(form.taxRate) / 100)))}</b>
                    </span>
                    {marginPercent({ currentPrice: basePrice, currentCost: Number(form.currentCost) || 0 }) !== null && (
                      <span>
                        Margen: <b className="text-slate-900">{marginPercent({ currentPrice: basePrice, currentCost: Number(form.currentCost) || 0 })} %</b>
                      </span>
                    )}
                  </div>
                )}
              </section>

              <section className="rounded-lg border border-slate-200 p-4">
                <h3 className="mb-3 text-base font-semibold text-slate-800">Inventario</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Input
                    label="Existencias iniciales"
                    type="number"
                    min={0}
                    step="any"
                    placeholder="0"
                    value={form.initialStock}
                    onChange={(e) => setForm({ ...form, initialStock: e.target.value })}
                    hint="En la sucursal actual. Se contabilizan al costo."
                  />
                  <Input
                    label="Stock mínimo"
                    type="number"
                    min={0}
                    step="any"
                    placeholder="0"
                    value={form.minStock}
                    onChange={(e) => setForm({ ...form, minStock: e.target.value })}
                    hint="Avisa cuando quede menos que esto."
                  />
                </div>
                {canUpdate && (
                  <div className="mt-4">
                    <NewProductPhotosPicker value={newPhotos} onChange={setNewPhotos} />
                  </div>
                )}
              </section>
            </div>
            {createMutation.isError && (
              <Alert tone="danger" className="mt-4">
                {(createMutation.error as Error).message}
              </Alert>
            )}
            {photoWarning && (
              <Alert tone="warning" className="mt-4">
                {photoWarning}
              </Alert>
            )}
          </Card>
          <div className="sticky bottom-0 z-10 -mx-4 mt-4 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
            <div className="flex items-center justify-end gap-3 pr-16">
              {productBlockReason && <span className="text-xs text-warning-600">{productBlockReason}</span>}
              <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
                Cancelar
              </Button>
              <Button type="submit" loading={createMutation.isPending} disabled={productBlockReason !== null}>
                Guardar producto
              </Button>
            </div>
          </div>
        </form>
      )}

      {photoWarning && !showForm && <Alert tone="warning">{photoWarning}</Alert>}

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={(v) => {
            setSearch(v);
            setLimit(PAGE_SIZE);
          }}
          placeholder="Buscar por nombre, SKU, código de barras o ubicación…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <Select label="Categoría" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">Todas</option>
                {categories?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select label="Marca" value={brandFilter} onChange={(e) => setBrandFilter(e.target.value)}>
                <option value="">Todas</option>
                {brands?.data.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Select label="Datos incompletos" value={missingFilter} onChange={(e) => setMissingFilter(e.target.value as typeof missingFilter)}>
                <option value="">Todos los productos</option>
                <option value="photo">Sin foto</option>
                <option value="barcode">Sin código de barras</option>
                <option value="category">Sin categoría</option>
                <option value="location">Sin ubicación</option>
              </Select>
            </>
          }
        />
        {isLoading ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">
            {all.length === 0 ? "Todavía no hay productos. Créelos uno a uno o impórtelos desde Excel." : "Ningún producto coincide con la búsqueda."}
          </p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Producto</Th>
                <Th>Ubicación</Th>
                <Th>Precio</Th>
                <Th className="text-right">Costo</Th>
                <Th>Categoría y marca</Th>
                <Th>Código de barras</Th>
                <Th className="text-right">Acciones</Th>
              </tr>
            </TableHead>
            <TableBody>
              {visible.map((p) => (
                <TableRow key={p.id}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <ProductPhotoCell productId={p.id} name={p.name} photoPath={p.photoPath} canEdit={canUpdate} />
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900">{p.name}</div>
                        <div className="text-xs text-slate-600">SKU {p.sku}</div>
                      </div>
                    </div>
                  </Td>
                  <Td>
                    {canUpdate ? (
                      <Input
                        placeholder="Sin ubicación"
                        aria-label={`Ubicación de ${p.name}`}
                        className="w-40 min-w-[10rem]"
                        maxLength={60}
                        defaultValue={p.location ?? ""}
                        key={p.location}
                        onBlur={(e) => {
                          const location = e.target.value.trim() || null;
                          if (location !== p.location) categoryBrandMutation.mutate({ id: p.id, location });
                        }}
                      />
                    ) : (
                      p.location ?? "-"
                    )}
                  </Td>
                  <Td>
                    {canManagePrice ? (
                      <Input
                        type="number"
                        defaultValue={p.currentPrice}
                        className="w-24"
                        onBlur={(e) => {
                          const price = Number(e.target.value);
                          if (price !== p.currentPrice) priceMutation.mutate({ id: p.id, price });
                        }}
                      />
                    ) : (
                      formatCOP(p.currentPrice)
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular-nums">
                    {formatCOP(p.currentCost)}
                    {marginPercent(p) !== null && (
                      <div className={`text-xs ${marginPercent(p)! < 0 ? "font-medium text-danger-700" : "text-slate-600"}`}>Margen {marginPercent(p)}%</div>
                    )}
                  </Td>
                  <Td>
                    {canUpdate ? (
                      <Select
                        aria-label={`Categoría de ${p.name}`}
                        className="w-40 min-w-[10rem]"
                        defaultValue={p.categoryId ?? ""}
                        key={p.categoryId}
                        onChange={(e) => categoryBrandMutation.mutate({ id: p.id, categoryId: e.target.value || null })}
                      >
                        <option value="">Sin categoria</option>
                        {categories?.data.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      categoryName(p.categoryId)
                    )}
                    <div className="mt-1" />
                    {canUpdate ? (
                      <Select
                        aria-label={`Marca de ${p.name}`}
                        className="w-40 min-w-[10rem]"
                        defaultValue={p.brandId ?? ""}
                        key={p.brandId}
                        onChange={(e) => categoryBrandMutation.mutate({ id: p.id, brandId: e.target.value || null })}
                      >
                        <option value="">Sin marca</option>
                        {brands?.data.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <div className="text-xs text-slate-600">{brandName(p.brandId)}</div>
                    )}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap items-center gap-1">
                      {p.barcodes.length > 0 && <span>{p.barcodes.join(", ")}</span>}
                      {canUpdateBarcode && (
                        <div className="flex items-center gap-1">
                          <Input
                            placeholder="+ codigo"
                            className="w-24"
                            value={barcodeDraft[p.id] ?? ""}
                            onChange={(e) => setBarcodeDraft((prev) => ({ ...prev, [p.id]: e.target.value }))}
                          />
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={barcodeMutation.isPending}
                            disabled={!barcodeDraft[p.id]}
                            onClick={() => barcodeMutation.mutate({ id: p.id, code: barcodeDraft[p.id] ?? "" })}
                          >
                            Agregar
                          </Button>
                        </div>
                      )}
                    </div>
                  </Td>
                  <Td className="text-right">
                    {canDelete && (
                      <Button
                        size="sm"
                        variant="danger"
                        loading={deleteMutation.isPending && deleteMutation.variables === p.id}
                        onClick={() => void confirmDelete(p)}
                      >
                        Eliminar
                      </Button>
                    )}
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {filtered.length > visible.length && (
          <div className="border-t border-slate-200 px-4 py-3 text-center">
            <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
              Ver {Math.min(PAGE_SIZE, filtered.length - visible.length)} más
            </Button>
          </div>
        )}
        {!isLoading && all.length > 0 && <ListFooter shown={visible.length} total={all.length} noun="productos" />}
      </Card>
    </div>
  );
}

function PriceListsSection() {
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => s.hasPermission("price-list.manage"));
  const { data: priceLists, isLoading } = useQuery({ queryKey: ["price-lists"], queryFn: listPriceLists });
  const { data: products } = useQuery({ queryKey: ["products"], queryFn: () => listProducts() });

  const [form, setForm] = useState({ code: "", name: "" });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [selectedListId, setSelectedListId] = useState("");

  function invalidateLists() {
    return queryClient.invalidateQueries({ queryKey: ["price-lists"] });
  }

  const createMutation = useMutation({
    mutationFn: () => createPriceList(form),
    onSuccess: () => {
      invalidateLists();
      setForm({ code: "", name: "" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) => updatePriceList(id, { name: editName }),
    onSuccess: () => {
      invalidateLists();
      setEditingId(null);
    },
  });

  const deactivateMutation = useMutation({
    mutationFn: deactivatePriceList,
    onSuccess: () => invalidateLists(),
  });

  const { data: productPrices } = useQuery({
    queryKey: ["price-list-prices", selectedListId],
    queryFn: () => listProductPrices(selectedListId),
    enabled: Boolean(selectedListId),
  });

  const setPriceMutation = useMutation({
    mutationFn: ({ productId, price }: { productId: string; price: number }) => setProductPrice(selectedListId, productId, price),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["price-list-prices", selectedListId] }),
  });

  const removePriceMutation = useMutation({
    mutationFn: (productId: string) => removeProductPrice(selectedListId, productId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["price-list-prices", selectedListId] }),
  });

  function overrideFor(productId: string): number | undefined {
    return productPrices?.data.find((p) => p.productId === productId)?.price;
  }

  return (
    <div className="space-y-6">
      {canManage && (
        <Card title="Nueva lista de precios">
          <p className="mb-3 text-sm text-slate-500">
            Cada lista puede tener un precio distinto por producto (ej. mayorista, VIP). Si un producto no tiene
            precio en la lista, se cobra el precio base del catalogo.
          </p>
          <form
            className="grid grid-cols-2 gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
          >
            <Input placeholder="Codigo" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />
            <Input placeholder="Nombre" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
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
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Codigo</Th>
                <Th>Nombre</Th>
                <Th>Estado</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {priceLists?.data.map((l) =>
                editingId === l.id ? (
                  <TableRow key={l.id}>
                    <Td className="font-medium text-slate-900">{l.code}</Td>
                    <Td>
                      <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
                    </Td>
                    <Td>
                      <Badge tone={l.isActive ? "success" : "neutral"}>{l.isActive ? "Activa" : "Inactiva"}</Badge>
                    </Td>
                    <Td className="space-x-2 text-right">
                      <Button size="sm" loading={updateMutation.isPending} onClick={() => updateMutation.mutate(l.id)}>
                        Guardar
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setEditingId(null)}>
                        Cancelar
                      </Button>
                    </Td>
                  </TableRow>
                ) : (
                  <TableRow key={l.id}>
                    <Td className="font-medium text-slate-900">{l.code}</Td>
                    <Td>{l.name}</Td>
                    <Td>
                      <Badge tone={l.isActive ? "success" : "neutral"}>{l.isActive ? "Activa" : "Inactiva"}</Badge>
                    </Td>
                    <Td className="space-x-2 text-right">
                      {canManage && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingId(l.id);
                              setEditName(l.name);
                            }}
                          >
                            Editar
                          </Button>
                          {l.isActive && (
                            <Button size="sm" variant="danger" loading={deactivateMutation.isPending} onClick={() => deactivateMutation.mutate(l.id)}>
                              Desactivar
                            </Button>
                          )}
                        </>
                      )}
                    </Td>
                  </TableRow>
                )
              )}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card title="Precios por producto">
        <Select className="mb-3" value={selectedListId} onChange={(e) => setSelectedListId(e.target.value)}>
          <option value="">Seleccionar lista...</option>
          {priceLists?.data
            .filter((l) => l.isActive)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.code} {l.name}
              </option>
            ))}
        </Select>
        {selectedListId && (
          <Table>
            <TableHead>
              <tr>
                <Th>Producto</Th>
                <Th>Precio base</Th>
                <Th>Precio en esta lista</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {products?.data.map((p) => {
                const override = overrideFor(p.id);
                return (
                  <TableRow key={p.id}>
                    <Td>{p.name}</Td>
                    <Td>{formatCOP(p.currentPrice)}</Td>
                    <Td>
                      {canManage ? (
                        <Input
                          type="number"
                          defaultValue={override}
                          placeholder="Usa el precio base"
                          className="w-28"
                          key={override}
                          onBlur={(e) => {
                            const price = Number(e.target.value);
                            if (e.target.value && price !== override) setPriceMutation.mutate({ productId: p.id, price });
                          }}
                        />
                      ) : override !== undefined ? (
                        formatCOP(override)
                      ) : (
                        "-"
                      )}
                    </Td>
                    <Td>
                      {canManage && override !== undefined && (
                        <Button size="sm" variant="secondary" onClick={() => removePriceMutation.mutate(p.id)}>
                          Quitar
                        </Button>
                      )}
                    </Td>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

type Section =
  | "products"
  | "price-lists"
  | "categories"
  | "brands"
  | "branches"
  | "movements"
  | "kardex"
  | "alerts"
  | "valuation"
  | "profitability";

const SECTION_LABELS: Record<Section, string> = {
  products: "Productos",
  "price-lists": "Listas de precios",
  categories: "Categorías",
  brands: "Marcas",
  branches: "Sucursales",
  movements: "Movimientos de stock",
  kardex: "Kardex",
  alerts: "Alertas de stock",
  valuation: "Inventario valorizado",
  profitability: "Rentabilidad",
};

/** Muestran costos y utilidades: solo con permiso de reportes financieros (el Cajero no los ve). */
const COST_SECTIONS = new Set<Section>(["valuation", "profitability"]);

export function ProductListPage() {
  const [params] = useSearchParams();
  const tabParam = params.get("tab") as Section | null;
  const [section, setSection] = useState<Section>(tabParam && tabParam in SECTION_LABELS ? tabParam : "products");
  const canSeeCosts = useAuthStore((s) => s.hasPermission("accounting.read"));
  const sections = (Object.keys(SECTION_LABELS) as Section[]).filter((s) => canSeeCosts || !COST_SECTIONS.has(s));

  return (
    <AppLayout>
      <h1 className="mb-3 text-lg font-semibold text-slate-900">Inventario</h1>
      <ModuleTabs label="Inventario" value={section} onChange={setSection} tabs={sections.map((s) => ({ value: s, label: SECTION_LABELS[s] }))} />

      {section === "products" && <ProductsSection />}
      {section === "price-lists" && <PriceListsSection />}
      {section === "categories" && <CategoriesSection />}
      {section === "brands" && <BrandsSection />}
      {section === "branches" && <BranchStockSection />}
      {section === "movements" && <StockMovementsSection />}
      {section === "kardex" && <KardexSection />}
      {section === "alerts" && <StockAlertsSection />}
      {section === "valuation" && canSeeCosts && <InventoryValuationSection />}
      {section === "profitability" && canSeeCosts && <ProfitabilitySection />}
    </AppLayout>
  );
}
