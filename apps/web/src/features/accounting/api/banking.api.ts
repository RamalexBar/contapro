import { apiFetch } from "../../../lib/api-client";

export interface BankAccountRecord {
  id: string;
  bankName: string;
  accountNumber: string;
  accountType: string;
  currentBalance: number;
  ledgerAccountId: string | null;
  ledgerAccountCode: string | null;
  ledgerAccountName: string | null;
  isPrimary: boolean;
}

export interface CreateBankAccountInput {
  bankName: string;
  accountNumber: string;
  accountType: string;
  ledgerAccountId?: string;
}

export interface BankTransactionRecord {
  id: string;
  bankAccountId: string;
  date: string;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
  reconciled: boolean;
}

export interface RegisterBankTransactionInput {
  date: string;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
}

export interface BankReconciliationItem {
  id: string;
  bankTransactionId: string | null;
  journalEntryLineId: string | null;
  matched: boolean;
}

export interface BankReconciliationRecord {
  id: string;
  bankAccountId: string;
  periodStart: string;
  periodEnd: string;
  statementBalance: number;
  bookBalance: number;
  status: string;
  createdAt: string;
  items: BankReconciliationItem[];
}

export interface StartBankReconciliationInput {
  bankAccountId: string;
  periodStart: string;
  periodEnd: string;
  statementBalance: number;
  bookBalance: number;
}

export function listBankAccounts(): Promise<{ data: BankAccountRecord[] }> {
  return apiFetch("/bank-accounts");
}

export function createBankAccount(input: CreateBankAccountInput): Promise<BankAccountRecord> {
  return apiFetch("/bank-accounts", { method: "POST", body: input });
}

export function linkBankLedgerAccount(bankAccountId: string, ledgerAccountId?: string): Promise<{ data: BankAccountRecord[] }> {
  return apiFetch(`/bank-accounts/${bankAccountId}/ledger-account`, { method: "POST", body: ledgerAccountId ? { ledgerAccountId } : {} });
}

export function setPrimaryBankAccount(bankAccountId: string): Promise<{ data: BankAccountRecord[] }> {
  return apiFetch(`/bank-accounts/${bankAccountId}/primary`, { method: "POST", body: {} });
}

export function listBankTransactions(bankAccountId: string): Promise<{ data: BankTransactionRecord[] }> {
  return apiFetch(`/bank-accounts/${bankAccountId}/transactions`);
}

export function registerBankTransaction(bankAccountId: string, input: RegisterBankTransactionInput): Promise<BankTransactionRecord> {
  return apiFetch(`/bank-accounts/${bankAccountId}/transactions`, { method: "POST", body: input });
}

export interface ExtractedBankTransaction {
  date: string;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
}

export interface ExtractedBankStatement {
  transactions: ExtractedBankTransaction[];
  warnings: string[];
}

export function extractBankStatement(fileBase64: string, mediaType: string): Promise<ExtractedBankStatement> {
  return apiFetch("/bank-accounts/extract-statement", { method: "POST", body: { fileBase64, mediaType } });
}

export function listBankReconciliations(): Promise<{ data: BankReconciliationRecord[] }> {
  return apiFetch("/bank-reconciliations");
}

export function getBankReconciliation(id: string): Promise<BankReconciliationRecord> {
  return apiFetch(`/bank-reconciliations/${id}`);
}

export function startBankReconciliation(input: StartBankReconciliationInput): Promise<BankReconciliationRecord> {
  return apiFetch("/bank-reconciliations", { method: "POST", body: input });
}

export interface SuggestedBankMatch {
  bankTransactionId: string;
  journalEntryLineId: string;
  amount: number;
  bankTransactionDate: string;
  journalEntryDate: string;
  journalEntryNumber: number;
  daysApart: number;
  confidence: "EXACT" | "PROBABLE";
  descriptionSimilarity: number;
}

export function getSuggestedBankReconciliationMatches(id: string): Promise<{ data: SuggestedBankMatch[] }> {
  return apiFetch(`/bank-reconciliations/${id}/suggested-matches`);
}

export function matchBankReconciliationItem(
  id: string,
  data: { bankTransactionId?: string; journalEntryLineId?: string }
): Promise<BankReconciliationRecord> {
  return apiFetch(`/bank-reconciliations/${id}/match`, { method: "POST", body: data });
}

export function closeBankReconciliation(id: string): Promise<BankReconciliationRecord> {
  return apiFetch(`/bank-reconciliations/${id}/close`, { method: "POST" });
}

export type TransferSide = { kind: "BANK"; bankAccountId: string } | { kind: "CASH"; ledgerAccountId?: string };

export interface TransferRecord {
  id: string;
  number: number;
  date: string;
  description: string;
  amount: number;
  fromAccount: string;
  toAccount: string;
  status: string;
}

export function listTransfers(): Promise<TransferRecord[]> {
  return apiFetch("/transfers");
}

export function registerTransfer(body: { from: TransferSide; to: TransferSide; amount: number; date: string; description?: string }): Promise<unknown> {
  return apiFetch("/transfers", { method: "POST", body });
}
