import type { ImportChartOfAccountsResult, ImportSiigoEntriesInput, ImportSiigoEntriesResult } from "@erp/shared-types";
import { apiFetch, openPdfInNewTab } from "../../../lib/api-client";

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";

export interface AccountRecord {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  parentId: string | null;
  level: number;
  isActive: boolean;
  acceptsEntries: boolean;
}

export interface CreateAccountInput {
  code: string;
  name: string;
  type: AccountType;
  parentId?: string;
  acceptsEntries?: boolean;
}

export interface UpdateAccountInput {
  name: string;
}

/** Nivel maximo (clase=1/grupo=2/cuenta=3) que se considera "cuenta principal" del PUC -- fija,
 * no editable. Misma frontera que MAX_PRINCIPAL_ACCOUNT_LEVEL en el backend
 * (apps/api/src/modules/accounting/domain/chart-of-accounts.repository.ts). */
export const MAX_PRINCIPAL_ACCOUNT_LEVEL = 3;

export interface JournalEntryLine {
  id: string;
  accountId: string;
  debit: number;
  credit: number;
  description: string | null;
}

export interface JournalEntryRecord {
  id: string;
  number: number;
  date: string;
  description: string;
  type: string;
  sourceType: string | null;
  sourceId: string | null;
  status: string;
  createdByUserId: string;
  postedAt: string | null;
  costCenterId: string | null;
  /** "Corregir asiento": el nuevo apunta al original y el original (anulado) al nuevo. */
  correctsEntryId?: string | null;
  correctedByEntryId?: string | null;
  lines: JournalEntryLine[];
}

export interface CreateJournalEntryLineInput {
  accountId: string;
  debit: number;
  credit: number;
  description?: string;
  /** Tercero de la linea (columna «Tercero», como Siigo). */
  thirdPartyType?: "Customer" | "Supplier" | "Employee";
  thirdPartyId?: string;
}

export interface CreateJournalEntryInput {
  date: string;
  description: string;
  lines: CreateJournalEntryLineInput[];
  costCenterId?: string;
}

export interface AccountBalance {
  accountId: string;
  code: string;
  name: string;
  balance: number;
  /** Presente solo cuando getBalanceSheet se llama con byThirdParty:true, para cuentas de
   * Clientes/Proveedores -- una fila por tercero en vez del total agregado de la cuenta. */
  thirdPartyName?: string;
}

export interface BalanceSheet {
  asOf: string;
  assets: AccountBalance[];
  totalAssets: number;
  liabilities: AccountBalance[];
  totalLiabilities: number;
  equity: AccountBalance[];
  totalEquity: number;
  netIncome: number;
  /** Utilidad del año del corte (desde el 1 de enero). */
  currentYearIncome: number;
  /** Resultados de años anteriores sin comprobante de cierre anual. */
  priorYearsIncome: number;
}

export interface IncomeStatement {
  from: string;
  to: string;
  income: AccountBalance[];
  totalIncome: number;
  expenses: AccountBalance[];
  totalExpenses: number;
  netIncome: number;
}

export interface CashFlowLine {
  type: string;
  total: number;
}

export interface CashFlowReport {
  from: string;
  to: string;
  cash: CashFlowLine[];
  totalCashIn: number;
  totalCashOut: number;
  netCash: number;
  bank: CashFlowLine[];
  totalBankIn: number;
  totalBankOut: number;
  netBank: number;
  netCashFlow: number;
}

export interface LedgerEntry {
  entryId: string;
  entryNumber: number;
  date: string;
  description: string | null;
  debit: number;
  credit: number;
  runningBalance: number;
}

export function listAccounts(): Promise<{ data: AccountRecord[] }> {
  return apiFetch("/chart-of-accounts");
}

export function createAccount(input: CreateAccountInput): Promise<AccountRecord> {
  return apiFetch("/chart-of-accounts", { method: "POST", body: input });
}

export function importChartOfAccounts(input: {
  rows: { code: string; name: string }[];
  rowNumbers: number[];
  dryRun: boolean;
}): Promise<ImportChartOfAccountsResult> {
  return apiFetch("/chart-of-accounts/import", { method: "POST", body: input });
}

export function importSiigoEntries(input: ImportSiigoEntriesInput): Promise<ImportSiigoEntriesResult> {
  return apiFetch("/journal-entries/import-siigo", { method: "POST", body: input });
}

export function updateAccount(id: string, input: UpdateAccountInput): Promise<AccountRecord> {
  return apiFetch(`/chart-of-accounts/${id}`, { method: "PATCH", body: input });
}

export function activateAccount(id: string): Promise<AccountRecord> {
  return apiFetch(`/chart-of-accounts/${id}/activate`, { method: "POST" });
}

export function deactivateAccount(id: string): Promise<AccountRecord> {
  return apiFetch(`/chart-of-accounts/${id}/deactivate`, { method: "POST" });
}

/** Reverso manual de que una cuenta principal haya dejado de admitir movimientos directos al
 * ganar una subcuenta -- rechaza si todavia le queda alguna subcuenta activa. */
export function enableAccountDirectEntries(id: string): Promise<AccountRecord> {
  return apiFetch(`/chart-of-accounts/${id}/enable-entries`, { method: "POST" });
}

export function listEntries(status?: string): Promise<{ data: JournalEntryRecord[] }> {
  return apiFetch(`/journal-entries${status ? `?status=${encodeURIComponent(status)}` : ""}`);
}

export function createEntry(input: CreateJournalEntryInput): Promise<JournalEntryRecord> {
  return apiFetch("/journal-entries", { method: "POST", body: input });
}

export function postEntry(id: string): Promise<JournalEntryRecord> {
  return apiFetch(`/journal-entries/${id}/post`, { method: "POST" });
}

export function voidEntry(id: string): Promise<JournalEntryRecord> {
  return apiFetch(`/journal-entries/${id}/void`, { method: "POST" });
}

export interface CorrectJournalEntryInput {
  date?: string;
  description: string;
  costCenterId?: string;
  lines: CreateJournalEntryLineInput[];
  reason: string;
}

/** Anula el comprobante y crea uno nuevo, ya contabilizado, con la correccion. En asientos
 * automaticos (venta, compra...) no deja cambiar el total ni la fecha. */
export function correctEntry(id: string, input: CorrectJournalEntryInput): Promise<JournalEntryRecord> {
  return apiFetch(`/journal-entries/${id}/correct`, { method: "POST", body: input });
}

/** Abre el PDF del comprobante en una pestana nueva (mismo patron que printThermalReceipt en
 * pos/api/sale.api.ts) -- el endpoint exige el token en el header Authorization, asi que no sirve
 * un <a href> directo. Desde ahi el usuario imprime con Ctrl+P / el icono de impresora del lector
 * de PDF del navegador. */
export function printJournalEntryPdf(entryId: string): Promise<void> {
  return openPdfInNewTab(`/journal-entries/${entryId}/pdf`);
}

export function getBalanceSheet(asOf?: string, byThirdParty?: boolean, branchId?: string): Promise<BalanceSheet> {
  const params = new URLSearchParams();
  if (asOf) params.set("asOf", asOf);
  if (byThirdParty) params.set("byThirdParty", "true");
  if (branchId) params.set("branchId", branchId);
  const query = params.toString();
  return apiFetch(`/reports/balance-sheet${query ? `?${query}` : ""}`);
}

export function getIncomeStatement(from: string, to: string, costCenterId?: string, branchId?: string): Promise<IncomeStatement> {
  const params = new URLSearchParams({ from, to });
  if (costCenterId) params.set("costCenterId", costCenterId);
  if (branchId) params.set("branchId", branchId);
  return apiFetch(`/reports/income-statement?${params.toString()}`);
}

export function getCashFlow(from: string, to: string): Promise<CashFlowReport> {
  return apiFetch(`/reports/cash-flow?from=${from}&to=${to}`);
}

export function getLedger(accountId: string, from?: string, to?: string, costCenterId?: string, branchId?: string): Promise<{ data: LedgerEntry[] }> {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (costCenterId) params.set("costCenterId", costCenterId);
  if (branchId) params.set("branchId", branchId);
  const query = params.toString();
  return apiFetch(`/reports/ledger/${accountId}${query ? `?${query}` : ""}`);
}

export interface FinancialPeriodRecord {
  id: string;
  year: number;
  month: number;
  status: "OPEN" | "CLOSED";
  closedAt: string | null;
}

export function listFinancialPeriods(year?: number): Promise<{ data: FinancialPeriodRecord[] }> {
  return apiFetch(`/financial-periods${year ? `?year=${year}` : ""}`);
}

export function closeFinancialPeriod(year: number, month: number): Promise<FinancialPeriodRecord> {
  return apiFetch(`/financial-periods/${year}/${month}/close`, { method: "POST" });
}

export function reopenFinancialPeriod(year: number, month: number): Promise<FinancialPeriodRecord> {
  return apiFetch(`/financial-periods/${year}/${month}/reopen`, { method: "POST" });
}

export type WithholdingType = "RETEFUENTE" | "RETEICA" | "RETEIVA";

export interface WithholdingConceptRecord {
  id: string;
  code: string;
  name: string;
  type: WithholdingType;
  ratePercent: number;
  isActive: boolean;
  dianConceptCode: string | null;
  /** Base minima en UVT desde la que se practica (0 = desde cualquier valor). */
  minBaseUvt: number;
  /** Tarifa si el proveedor no declara renta (null = la misma). */
  nonDeclarantRatePercent: number | null;
}

export interface CreateWithholdingConceptInput {
  code: string;
  name: string;
  type: WithholdingType;
  ratePercent: number;
  dianConceptCode?: string;
  minBaseUvt?: number;
  nonDeclarantRatePercent?: number | null;
}

export interface UpdateWithholdingConceptInput {
  name?: string;
  ratePercent?: number;
  dianConceptCode?: string;
  minBaseUvt?: number;
  nonDeclarantRatePercent?: number | null;
}

/** Misma regla que el servidor (resolve-purchase-withholding.ts): base minima y tarifa de no declarante. */
export function previewPurchaseWithholding(
  concept: WithholdingConceptRecord,
  base: number,
  purchaseSubtotal: number,
  supplierDeclarant: boolean,
  uvt: number | null,
  supplierTaxStatus?: { simpleTaxRegime: boolean; selfWithholder: boolean; largeTaxpayer: boolean }
): { applies: boolean; ratePercent: number; minimum: number; exemption: string | null } {
  // Mismo criterio que retefuenteExemption en el servidor (resolve-purchase-withholding.ts).
  const exemptionLabels = supplierTaxStatus
    ? [
        supplierTaxStatus.simpleTaxRegime ? "régimen simple" : null,
        supplierTaxStatus.selfWithholder ? "autorretenedor" : null,
        supplierTaxStatus.largeTaxpayer ? "gran contribuyente" : null,
      ].filter((l): l is string => l !== null)
    : [];
  const exemption = concept.type === "RETEFUENTE" && exemptionLabels.length > 0 ? exemptionLabels.join(", ") : null;
  if (exemption) return { applies: false, ratePercent: concept.ratePercent, minimum: 0, exemption };
  const ratePercent =
    concept.type === "RETEFUENTE" && !supplierDeclarant && concept.nonDeclarantRatePercent !== null ? concept.nonDeclarantRatePercent : concept.ratePercent;
  const minimum = uvt ? concept.minBaseUvt * uvt : 0;
  const measured = concept.type === "RETEIVA" ? purchaseSubtotal : base;
  return { applies: !(minimum > 0 && measured < minimum), ratePercent, minimum, exemption: null };
}

export function listWithholdingConcepts(): Promise<{ data: WithholdingConceptRecord[]; uvt: number | null }> {
  return apiFetch("/withholding-concepts");
}

export function createWithholdingConcept(input: CreateWithholdingConceptInput): Promise<WithholdingConceptRecord> {
  return apiFetch("/withholding-concepts", { method: "POST", body: input });
}

export function updateWithholdingConcept(id: string, input: UpdateWithholdingConceptInput): Promise<WithholdingConceptRecord> {
  return apiFetch(`/withholding-concepts/${id}`, { method: "PATCH", body: input });
}

export function deactivateWithholdingConcept(id: string): Promise<WithholdingConceptRecord> {
  return apiFetch(`/withholding-concepts/${id}/deactivate`, { method: "POST" });
}

export interface CostCenterRecord {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface CreateCostCenterInput {
  code: string;
  name: string;
}

export interface UpdateCostCenterInput {
  name?: string;
}

export function listCostCenters(): Promise<{ data: CostCenterRecord[] }> {
  return apiFetch("/cost-centers");
}

export function createCostCenter(input: CreateCostCenterInput): Promise<CostCenterRecord> {
  return apiFetch("/cost-centers", { method: "POST", body: input });
}

export function updateCostCenter(id: string, input: UpdateCostCenterInput): Promise<CostCenterRecord> {
  return apiFetch(`/cost-centers/${id}`, { method: "PATCH", body: input });
}

export function deactivateCostCenter(id: string): Promise<CostCenterRecord> {
  return apiFetch(`/cost-centers/${id}/deactivate`, { method: "POST" });
}

export interface VatSummary {
  from: string;
  to: string;
  generated: number;
  deductible: number;
  balance: number;
  /** Retenciones de IVA que le practicaron (restan del IVA a pagar). */
  withheldFromUs: number;
  /** balance - withheldFromUs: positivo = a pagar, negativo = a favor. */
  toPay: number;
  /** Retencion de IVA que la empresa practico (formulario 350, informativo). */
  withheldByUs: number;
  byOrigin: { origin: string; label: string; generated: number; deductible: number }[];
  byRate: { taxType: string; taxRate: number; salesBase: number; salesTax: number; returnsBase: number; returnsTax: number }[];
  shiftClosesWithoutDetail: number;
  consumptionTax: number;
}

/** Resumen de IVA del periodo (formulario 300). */
/** Estados financieros NIIF (Situacion Financiera + Resultados por funcion), con los mismos saldos. */
export interface NiifLine {
  line: string;
  amount: number;
  accounts: { code: string; name: string; amount: number }[];
}
export interface NiifStatements {
  financialPosition: {
    asOf: string;
    sections: { key: string; title: string; lines: NiifLine[]; total: number }[];
    totalAssets: number;
    totalLiabilities: number;
    totalEquity: number;
    balanced: boolean;
  };
  profitOrLoss: {
    lines: Record<"revenue" | "costOfSales" | "otherIncome" | "adminExpenses" | "sellingExpenses" | "otherExpenses" | "financeIncome" | "financeCosts" | "incomeTax", NiifLine>;
    grossProfit: number;
    operatingProfit: number;
    profitBeforeTax: number;
    profitForPeriod: number;
  };
}

export function getNiifStatements(asOf: string, from: string, branchId?: string): Promise<NiifStatements> {
  const params = new URLSearchParams({ asOf, from });
  if (branchId) params.set("branchId", branchId);
  return apiFetch(`/reports/niif?${params.toString()}`);
}

export function getVatSummary(from: string, to: string, branchId?: string): Promise<VatSummary> {
  const params = new URLSearchParams({ from, to });
  if (branchId) params.set("branchId", branchId);
  return apiFetch(`/reports/vat-summary?${params.toString()}`);
}

export interface TrialBalanceAmounts {
  opening: number;
  debit: number;
  credit: number;
  closing: number;
}

export interface TrialBalanceThirdPartyRow extends TrialBalanceAmounts {
  thirdPartyId: string | null;
  name: string;
  document: string | null;
}

export interface TrialBalanceAccountRow extends TrialBalanceAmounts {
  accountId: string;
  code: string;
  name: string;
  type: AccountType;
  nature: "DEBIT" | "CREDIT";
  thirdParties: TrialBalanceThirdPartyRow[];
}

export interface TrialBalanceByThirdParty {
  from: string;
  to: string;
  accounts: TrialBalanceAccountRow[];
  totalDebit: number;
  totalCredit: number;
}

export function getTrialBalanceByThirdParty(from: string, to: string, branchId?: string): Promise<TrialBalanceByThirdParty> {
  const params = new URLSearchParams({ from, to });
  if (branchId) params.set("branchId", branchId);
  return apiFetch(`/reports/trial-balance-by-third-party?${params.toString()}`);
}

export interface InventoryReconciliation {
  ledgerBalance: number;
  inventoryValue: number;
  difference: number;
  entry: { id: string; number: number } | null;
  /** Empresa del combo Cajapro: su inventario vive en Cajapro y la conciliacion no aplica. */
  cajaproCombo: boolean;
}

export function getInventoryReconciliation(): Promise<InventoryReconciliation> {
  return apiFetch("/inventory-reconciliation");
}

export function regularizeInventoryAccount(): Promise<InventoryReconciliation> {
  return apiFetch("/inventory-reconciliation/regularize", { method: "POST" });
}

// ---- Cierre contable anual y formulario 350 (2026-11-24) ----

export interface AnnualClosingPreview {
  year: number;
  alreadyClosed: boolean;
  closingEntryNumber: number | null;
  totalIncome: number;
  totalExpenses: number;
  netIncome: number;
  lines: { accountId: string; code: string; name: string; debit: number; credit: number }[];
}

export function previewAnnualClosing(year: number): Promise<AnnualClosingPreview> {
  return apiFetch(`/accounting/annual-closing?year=${year}`);
}

export function postAnnualClosing(year: number): Promise<{ id: string; number: number }> {
  return apiFetch("/accounting/annual-closing", { method: "POST", body: { year } });
}

export interface WithholdingReturn {
  year: number;
  month: number;
  rows: { line: string; label: string; base: number; amount: number; count: number }[];
  totalRetefuente: number;
  totalReteiva: number;
  totalToPay: number;
  reteicaInformative: number;
  paymentEntryNumber: number | null;
}

export function getWithholdingReturn(year: number, month: number): Promise<WithholdingReturn> {
  return apiFetch(`/reports/withholding-return?year=${year}&month=${month}`);
}

export function payWithholdingReturn(input: { year: number; month: number; paidFrom: "BANK" | "CASH"; paymentDate: string }): Promise<{ id: string; number: number }> {
  return apiFetch("/reports/withholding-return/payment", { method: "POST", body: input });
}
