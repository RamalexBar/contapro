import { describe, expect, it } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { RegisterTransferUseCase } from "./register-transfer.use-case";
import { PostReceivableAdjustmentJournalEntryUseCase } from "./post-receivable-adjustment-journal-entry.use-case";

type Acc = { id: string; code: string; name: string; type: string; parentId: null; level: number; isActive: boolean; acceptsEntries: boolean };
const acc = (code: string, name: string): Acc => ({ id: `acc-${code}`, code, name, type: "ASSET", parentId: null, level: 4, isActive: true, acceptsEntries: true });

function setup() {
  const accounts = [acc("110505", "Caja general"), acc("110510", "Caja menor"), acc("111005", "Bancolombia ahorros 1234"), acc("111010", "Davivienda corriente 9876"), acc("130505", "Clientes nacionales")];
  const accountRepo = {
    list: async () => accounts,
    findByIdOrThrow: async (id: string) => accounts.find((a) => a.id === id)!,
    resolvePostingAccount: async (d: { code: string }) => accounts.find((a) => a.code.startsWith(d.code)) ?? { ...acc(d.code, "Nueva"), id: `acc-${d.code}` },
    findByCode: async (code: string) => accounts.find((a) => a.code === code) ?? null,
    upsertByCode: async (d: { code: string; name: string }) => accounts.find((a) => a.code === d.code) ?? (accounts.push({ ...acc(d.code, d.name), parentId: null }), accounts.at(-1)!),
    create: async (d: { code: string; name: string; parentId?: string }) => (accounts.push({ ...acc(d.code, d.name), parentId: (d.parentId ?? null) as null }), accounts.at(-1)!),
  };
  const banks = [
    { id: "bank-1", bankName: "Bancolombia", accountNumber: "000-1234", ledgerAccountId: "acc-111005" },
    { id: "bank-2", bankName: "Davivienda", accountNumber: "9876", ledgerAccountId: "acc-111010" },
  ];
  const bankRepo = { findByIdOrThrow: async (id: string) => banks.find((b) => b.id === id)! };
  const bankLedger = { ledgerAccountFor: async (id: string) => accounts.find((a) => a.id === banks.find((b) => b.id === id)!.ledgerAccountId)! };
  const bankTx: { bankAccountId: string; type: string; amount: number }[] = [];
  const bankTransactionRepo = { create: async (d: { bankAccountId: string; type: "DEBIT" | "CREDIT"; amount: number }) => (bankTx.push(d), d) };
  const entries: any[] = [];
  const createEntry = { execute: async (d: any) => (entries.push({ ...d, id: `e${entries.length + 1}`, number: entries.length + 1, status: "DRAFT" }), entries.at(-1)) };
  const postEntry = { execute: async (id: string) => Object.assign(entries.find((e) => e.id === id), { status: "POSTED" }) };
  const audits: string[] = [];
  const audit = { record: async (a: { action: string }) => void audits.push(a.action) };
  const journalRepo = { list: async () => entries };
  const useCase = new RegisterTransferUseCase(accountRepo as any, bankRepo as any, bankLedger as any, bankTransactionRepo as any, journalRepo as any, createEntry as any, postEntry as any, audit as any);
  return { useCase, entries, bankTx, audits, accountRepo, createEntry, postEntry };
}

const run = <T>(fn: () => Promise<T>) => tenantStorage.run({ companyId: "c1", userId: "u1", branchId: null } as any, fn);
const date = new Date("2026-12-18T17:00:00Z");

describe("RegisterTransferUseCase", () => {
  it("cash deposit into a bank: debit bank, credit cash, bank inflow", async () => {
    const { useCase, entries, bankTx, audits } = setup();
    await run(() => useCase.execute({ from: { kind: "CASH" }, to: { kind: "BANK", bankAccountId: "bank-1" }, amount: 500000, date }));
    expect(entries[0].lines).toEqual([
      expect.objectContaining({ accountId: "acc-111005", debit: 500000, credit: 0 }),
      expect.objectContaining({ accountId: "acc-110505", debit: 0, credit: 500000 }),
    ]);
    expect(entries[0]).toMatchObject({ type: "TRANSFER", status: "POSTED", description: "Traslado de Caja general a Bancolombia 1234" });
    expect(bankTx).toEqual([expect.objectContaining({ bankAccountId: "bank-1", type: "CREDIT", amount: 500000 })]);
    expect(audits).toEqual(["FUNDS_TRANSFERRED"]);
  });

  it("bank to bank records the outflow and the inflow", async () => {
    const { useCase, bankTx } = setup();
    await run(() => useCase.execute({ from: { kind: "BANK", bankAccountId: "bank-1" }, to: { kind: "BANK", bankAccountId: "bank-2" }, amount: 100, date }));
    expect(bankTx.map((t) => `${t.bankAccountId}:${t.type}`)).toEqual(["bank-1:DEBIT", "bank-2:CREDIT"]);
  });

  it("rejects same account, zero amount and non-cash ledger as cash", async () => {
    const { useCase, entries } = setup();
    await expect(run(() => useCase.execute({ from: { kind: "BANK", bankAccountId: "bank-1" }, to: { kind: "BANK", bankAccountId: "bank-1" }, amount: 1, date }))).rejects.toThrow(/distintas/);
    await expect(run(() => useCase.execute({ from: { kind: "CASH" }, to: { kind: "BANK", bankAccountId: "bank-1" }, amount: 0, date }))).rejects.toThrow(/mayor a cero/);
    await expect(run(() => useCase.execute({ from: { kind: "CASH", ledgerAccountId: "acc-130505" }, to: { kind: "CASH" }, amount: 1, date }))).rejects.toThrow(/no es una caja/);
    expect(entries).toHaveLength(0);
  });
});

describe("PostReceivableAdjustmentJournalEntryUseCase", () => {
  it("debits the reason's expense account and credits Clientes", async () => {
    const { accountRepo, createEntry, postEntry, entries } = setup();
    const useCase = new PostReceivableAdjustmentJournalEntryUseCase(accountRepo as any, createEntry as any, postEntry as any);
    await run(() => useCase.execute({ accountReceivablePaymentId: "p1", branchId: "b1", date, customerName: "Ana", documentLabel: "FV-1", amount: 300, reason: "ROUNDING" }));
    expect(entries[0]).toMatchObject({ type: "RECEIVABLE_ADJUSTMENT", sourceType: "AccountReceivablePayment", sourceId: "p1", status: "POSTED" });
    expect(entries[0].lines).toEqual([
      expect.objectContaining({ accountId: "acc-539595", debit: 300 }),
      expect.objectContaining({ accountId: "acc-130505", credit: 300 }),
    ]);
    await expect(accountRepo.list().then((l) => l.find((a) => a.code === "539595")?.parentId)).resolves.toBe("acc-5395");
  });
});
