import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Select } from "../../../components/ui/Select";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { PageHeader } from "../../../components/ui/PageHeader";
import { ListToolbar, ListFooter, type ActiveFilter } from "../../../components/ui/ListToolbar";
import { downloadWorkbook } from "../../../lib/spreadsheet";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { listAccounts, listEntries, type JournalEntryRecord } from "../api/accounting.api";

const ENTRY_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Borrador",
  POSTED: "Confirmado",
  VOID: "Anulado",
};

function entryStatusTone(status: string): "neutral" | "success" | "danger" {
  if (status === "POSTED") return "success";
  if (status === "VOID") return "danger";
  return "neutral";
}

/** De donde salio el comprobante (sourceType), en palabras del usuario. */
const SOURCE_LABEL: Record<string, string> = {
  SiigoImport: "Siigo",
  Sale: "Venta",
  ManualInvoice: "Factura",
  Return: "Devolución",
  Purchase: "Compra",
  SupplierPayment: "Pago a proveedor",
  Expense: "Gasto",
  Payroll: "Nómina",
  DepreciationEntry: "Depreciación",
  Commission: "Comisión",
  CashSession: "Caja",
  ExternalShiftClose: "Caja",
  StockMovement: "Inventario",
  InventoryRegularization: "Inventario",
  Product: "Inventario",
  AccountReceivablePayment: "Recaudo",
  WithholdingReturn350: "Impuestos",
  BenefitSettlement: "Nómina",
  DebitNote: "Nota débito",
  CreditNote: "Nota crédito",
  AnnualClosing: "Cierre",
};

function sourceLabel(e: JournalEntryRecord): string {
  if (e.type === "CLOSING") return "Cierre";
  if (!e.sourceType || e.sourceType === "MANUAL") return "Manual";
  return SOURCE_LABEL[e.sourceType] ?? "Automático";
}

function formatLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const now = new Date();
const PERIODS = {
  month: { label: "Este mes", from: formatLocalDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: formatLocalDate(now) },
  year: { label: "Este año", from: `${now.getFullYear()}-01-01`, to: formatLocalDate(now) },
  lastYear: { label: "Año anterior", from: `${now.getFullYear() - 1}-01-01`, to: `${now.getFullYear() - 1}-12-31` },
  all: { label: "Todo", from: "", to: "" },
};

const PAGE_SIZE = 100;

/** Vista de solo lectura del Libro Diario -- a diferencia de la pestana "Comprobantes" de
 * Contabilidad (pensada para crear/confirmar/anular), esta es para que cualquiera con permiso de
 * lectura revise rapido como quedaron asentados los movimientos: una fila por comprobante que se
 * despliega con sus cuentas, buscador (numero, descripcion, cuenta o texto de las lineas -- ahi
 * quedan los terceros de lo importado de Siigo), filtros como etiquetas y Excel linea por linea. */
export function JournalBookPage() {
  const canRead = useAuthStore((s) => s.hasPermission("accounting.read"));
  const [from, setFrom] = useState(PERIODS.month.from);
  const [to, setTo] = useState(PERIODS.month.to);
  const [status, setStatus] = useState<"ALL" | "POSTED" | "DRAFT" | "VOID">("POSTED");
  const [source, setSource] = useState("ALL");
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [visible, setVisible] = useState(PAGE_SIZE);

  const { data: entries, isLoading } = useQuery({
    queryKey: ["accounting", "entries", "journal-book"],
    queryFn: () => listEntries(),
    enabled: canRead,
  });
  const { data: accounts } = useQuery({
    queryKey: ["accounting", "accounts"],
    queryFn: listAccounts,
    enabled: canRead,
  });

  const accountById = useMemo(() => new Map((accounts?.data ?? []).map((a) => [a.id, a])), [accounts]);
  const accountLabel = (accountId: string) => {
    const a = accountById.get(accountId);
    return a ? `${a.code} ${a.name}` : accountId;
  };

  const all = entries?.data ?? [];
  const term = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    return all
      .filter((e) => (!from || e.date.slice(0, 10) >= from) && (!to || e.date.slice(0, 10) <= to))
      .filter((e) => status === "ALL" || e.status === status)
      .filter((e) => source === "ALL" || sourceLabel(e) === source)
      .filter((e) => {
        if (!term) return true;
        if (String(e.number) === term.replace(/^#/, "") || e.description.toLowerCase().includes(term)) return true;
        return e.lines.some(
          (l) => (l.description ?? "").toLowerCase().includes(term) || (accountById.get(l.accountId)?.code ?? "").startsWith(term),
        );
      })
      .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
  }, [all, from, to, status, source, term, accountById]);

  const totalDebit = filtered.reduce((sum, e) => sum + e.lines.reduce((s, l) => s + l.debit, 0), 0);
  const totalCredit = filtered.reduce((sum, e) => sum + e.lines.reduce((s, l) => s + l.credit, 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.01;
  const sources = Array.from(new Set(all.map(sourceLabel))).sort();

  const periodLabel = Object.values(PERIODS).find((p) => p.from === from && p.to === to)?.label;
  const activeFilters: ActiveFilter[] = [];
  if (from || to) {
    activeFilters.push({
      label: `Periodo: ${periodLabel ?? `${from || "inicio"} a ${to || "hoy"}`}`,
      onRemove: () => {
        setFrom("");
        setTo("");
      },
    });
  }
  if (status !== "ALL") activeFilters.push({ label: `Estado: ${ENTRY_STATUS_LABEL[status]}s`, onRemove: () => setStatus("ALL") });
  if (source !== "ALL") activeFilters.push({ label: `Origen: ${source}`, onRemove: () => setSource("ALL") });

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exportJournal() {
    const rows: unknown[][] = [
      [`Libro Diario ${from || "inicio"} a ${to || "hoy"}`],
      [],
      ["Fecha", "Comprobante", "Descripción", "Origen", "Estado", "Cuenta", "Nombre de la cuenta", "Detalle de la línea", "Débito", "Crédito"],
    ];
    for (const e of filtered) {
      for (const l of e.lines) {
        const a = accountById.get(l.accountId);
        rows.push([
          e.date.slice(0, 10),
          e.number,
          e.description,
          sourceLabel(e),
          ENTRY_STATUS_LABEL[e.status] ?? e.status,
          a?.code ?? "",
          a?.name ?? "",
          l.description ?? "",
          l.debit,
          l.credit,
        ]);
      }
    }
    rows.push([], ["", "", "", "", "", "", "", "TOTALES", totalDebit, totalCredit]);
    return downloadWorkbook(`libro-diario_${from || "inicio"}_${to || "hoy"}.xlsx`, "Libro Diario", rows, [11, 11, 40, 12, 11, 12, 32, 40, 15, 15]);
  }

  if (!canRead) {
    return (
      <AppLayout>
        <h1 className="mb-4 text-lg font-semibold text-slate-900">Libro Diario</h1>
        <Alert tone="warning">Tu usuario no tiene permiso para ver esta seccion.</Alert>
      </AppLayout>
    );
  }

  const shown = filtered.slice(0, visible);

  return (
    <AppLayout>
      <PageHeader
        title="Libro Diario"
        subtitle={
          <>
            {filtered.length} comprobantes · débitos {formatCOP(totalDebit)} · créditos {formatCOP(totalCredit)}
            {filtered.length > 0 &&
              (balanced ? (
                <span className="font-medium text-success-700"> · cuadra</span>
              ) : (
                <span className="font-medium text-danger-700"> · diferencia {formatCOP(totalDebit - totalCredit)}</span>
              ))}
          </>
        }
        actions={
          <>
            <Button
              variant="secondary"
              disabled={shown.length === 0}
              onClick={() => setExpanded(expanded.size > 0 ? new Set() : new Set(shown.map((e) => e.id)))}
            >
              {expanded.size > 0 ? "Contraer todo" : "Desplegar todo"}
            </Button>
            <Button variant="secondary" onClick={() => void exportJournal()} disabled={filtered.length === 0}>
              <Download size={16} className="text-success-700" aria-hidden="true" />
              Descargar Excel
            </Button>
          </>
        }
      />

      <Card noPadding>
        <ListToolbar
          search={search}
          onSearch={(v) => {
            setSearch(v);
            setVisible(PAGE_SIZE);
          }}
          placeholder="Buscar por número, descripción, cuenta (ej. 2205) o tercero…"
          activeFilters={activeFilters}
          filtersOpen={filtersOpen}
          onToggleFilters={() => setFiltersOpen((v) => !v)}
          filters={
            <>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(PERIODS).map(([key, p]) => (
                  <Button
                    key={key}
                    size="sm"
                    variant={p.from === from && p.to === to ? "primary" : "secondary"}
                    onClick={() => {
                      setFrom(p.from);
                      setTo(p.to);
                      setVisible(PAGE_SIZE);
                    }}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <Input type="date" label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} />
              <Input type="date" label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} />
              <Select label="Estado" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="ALL">Todos</option>
                <option value="POSTED">Confirmados</option>
                <option value="DRAFT">Borradores</option>
                <option value="VOID">Anulados</option>
              </Select>
              <Select label="Origen" value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="ALL">Todos</option>
                {sources.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </>
          }
        />

        {isLoading ? (
          <Spinner />
        ) : filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-600">No hay comprobantes con esos filtros.</p>
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th className="w-8" />
                <Th>Fecha</Th>
                <Th>Número</Th>
                <Th>Descripción</Th>
                <Th>Origen</Th>
                <Th className="text-right">Valor</Th>
                <Th>Estado</Th>
              </tr>
            </TableHead>
            <TableBody>
              {shown.map((entry) => {
                const isExpanded = expanded.has(entry.id);
                const debit = entry.lines.reduce((sum, l) => sum + l.debit, 0);
                const credit = entry.lines.reduce((sum, l) => sum + l.credit, 0);
                return (
                  <Fragment key={entry.id}>
                    <TableRow className="cursor-pointer" onClick={() => toggle(entry.id)}>
                      <Td>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Ocultar cuentas del comprobante ${entry.number}` : `Ver cuentas del comprobante ${entry.number}`}
                          className="rounded p-0.5 text-slate-500 hover:bg-slate-200"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(entry.id);
                          }}
                        >
                          {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </button>
                      </Td>
                      <Td className="whitespace-nowrap tabular-nums text-slate-600">{entry.date.slice(0, 10)}</Td>
                      <Td className="whitespace-nowrap font-medium text-slate-900">#{entry.number}</Td>
                      <Td className="text-slate-800">{entry.description}</Td>
                      <Td>
                        <Badge tone={sourceLabel(entry) === "Siigo" ? "info" : "neutral"}>{sourceLabel(entry)}</Badge>
                      </Td>
                      <Td className="whitespace-nowrap text-right tabular-nums text-slate-900">{formatCOP(debit)}</Td>
                      <Td>
                        <Badge tone={entryStatusTone(entry.status)}>{ENTRY_STATUS_LABEL[entry.status] ?? entry.status}</Badge>
                      </Td>
                    </TableRow>
                    {isExpanded && (
                      <tr className="bg-slate-50">
                        <td colSpan={7} className="px-4 pb-3 pt-1">
                          <table className="w-full text-left text-sm">
                            <thead className="text-xs uppercase tracking-wide text-slate-500">
                              <tr>
                                <th className="px-3 py-1.5 font-medium">Cuenta</th>
                                <th className="px-3 py-1.5 font-medium">Detalle</th>
                                <th className="px-3 py-1.5 text-right font-medium">Débito</th>
                                <th className="px-3 py-1.5 text-right font-medium">Crédito</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {entry.lines.map((line) => (
                                <tr key={line.id}>
                                  <td className="px-3 py-1.5 text-slate-800">{accountLabel(line.accountId)}</td>
                                  <td className="px-3 py-1.5 text-slate-600">{line.description ?? "—"}</td>
                                  <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{line.debit ? formatCOP(line.debit) : ""}</td>
                                  <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{line.credit ? formatCOP(line.credit) : ""}</td>
                                </tr>
                              ))}
                              <tr className="font-medium text-slate-900">
                                <td className="px-3 py-1.5" colSpan={2}>
                                  Total
                                </td>
                                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatCOP(debit)}</td>
                                <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{formatCOP(credit)}</td>
                              </tr>
                            </tbody>
                          </table>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        )}
        {filtered.length > visible && (
          <div className="border-t border-slate-200 px-4 py-3 text-center">
            <Button variant="secondary" size="sm" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
              Mostrar {Math.min(PAGE_SIZE, filtered.length - visible)} más
            </Button>
          </div>
        )}
        {!isLoading && all.length > 0 && <ListFooter shown={shown.length} total={filtered.length} noun="comprobantes del filtro" />}
      </Card>
    </AppLayout>
  );
}
