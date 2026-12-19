import { describe, expect, it, vi } from "vitest";
import { buildSiigoPurchases, ImportSiigoPurchasesUseCase, parseSiigoInstallment } from "./import-siigo-purchases.use-case";
import type { ImportedPurchaseData, ISiigoPurchaseImportStore, SiigoLedgerEntry, SiigoLedgerLine } from "../../domain/siigo-purchase-import.store";

const d1 = { type: "Supplier", id: "sup-d1", document: "900276962", name: "D1 S.A.S" };
const ana = { type: "Employee", id: "emp-ana", document: "42148096", name: "Ana Milena Aguirre" };
const L = (accountCode: string, debit: number, credit: number, description: string | null, thirdParty: SiigoLedgerLine["thirdParty"] = d1): SiigoLedgerLine => ({
  accountId: `acc-${accountCode}`, accountCode, debit, credit, description, thirdParty,
});
const E = (reference: string, date: string, lines: SiigoLedgerLine[]): SiigoLedgerEntry => ({
  journalEntryId: `je-${reference}`, reference, branchId: "b1", date: new Date(`${date}T12:00:00-05:00`), lines,
});

const fc = E("FC-1-300", "2026-01-20", [
  L("229999", 0, 30726, "I5K-7310890 Cuota: 1 Fecha: 20/02/2026"),
  L("51956001", 25820, 0, "Casino y restaurante"),
  L("24080201", 4906, 0, "IVA 19%"),
]);
const ds = E("DS-1-15", "2026-09-30", [
  L("229999", 0, 650000, "DS-15 Cuota: 1 Fecha: 30/09/2026", ana),
  L("51103001", 715000, 0, "Asesoria contador", ana),
  L("23651501", 0, 65000, "Retención honorarios", ana),
]);
const rp = E("RP-999-280", "2026-02-04", [
  L("11050501", 0, 10000, "Efectivo"),
  L("229999", 10000, 0, "I5K-7310890 Cuota: 1  Fecha: 04/02/2026"),
]);
const rpUnknown = E("RP-999-281", "2026-02-05", [L("11100501", 0, 3400, "Bancos"), L("229999", 3400, 0, "XYZ-1 Cuota: 1")]);

describe("parseSiigoInstallment", () => {
  it("takes the supplier invoice and the installment due date", () => {
    expect(parseSiigoInstallment("I5K-7310890 Cuota: 1 Fecha: 20/01/2026")).toEqual({ invoice: "I5K-7310890", due: "2026-01-20" });
    expect(parseSiigoInstallment("RC-1-3 Cuota:  1  Date: 30/01/2026")).toEqual({ invoice: "RC-1-3", due: "2026-01-30" });
  });
});

describe("buildSiigoPurchases", () => {
  it("builds purchases with tax, retention and payable, and matches payments by supplier and invoice", () => {
    const b = buildSiigoPurchases([rp, fc, ds, rpUnknown]);
    const purchase = b.purchases.find((p) => p.reference === "FC-1-300")!;
    expect(purchase).toMatchObject({ invoiceNumber: "I5K-7310890", subtotal: 25820, taxTotal: 4906, total: 30726, payable: 30726, payableAccountId: "acc-229999" });
    expect(purchase.dueDate.toISOString().slice(0, 10)).toBe("2026-02-20");
    expect(purchase.payments).toEqual([expect.objectContaining({ externalNumber: "RP-999-280", amount: 10000, method: "CASH" })]);
    expect(b.purchases.find((p) => p.reference === "DS-1-15")).toMatchObject({ total: 715000, retentionTotal: 65000, payable: 650000, invoiceNumber: "DS-15" });
    expect(b.unmatchedPayments).toEqual([expect.objectContaining({ reference: "RP-999-281", amount: 3400 })]);
  });
});

describe("buildSiigoPurchases without the invoice number on the purchase", () => {
  it("matches the payment by supplier and amount and takes the invoice number from it", () => {
    const fcNoInvoice = E("FC-1-301", "2026-01-20", [L("229999", 0, 25820, "Cajas menores"), L("51956001", 25820, 0, "Casino")]);
    const older = E("FC-1-299", "2026-01-10", [L("229999", 0, 50000, "Cajas menores"), L("51956001", 50000, 0, "Casino")]);
    const pay = E("RP-999-300", "2026-01-25", [L("11100501", 0, 25820, "Bancos"), L("229999", 25820, 0, "I5K-1 Cuota: 1 Fecha: 25/01/2026")]);
    const b = buildSiigoPurchases([pay, fcNoInvoice, older]);
    const matched = b.purchases.find((p) => p.reference === "FC-1-301")!;
    expect(matched).toMatchObject({ invoiceNumber: "I5K-1" });
    expect(matched.payments).toEqual([expect.objectContaining({ amount: 25820, method: "TRANSFER" })]);
    expect(b.purchases.find((p) => p.reference === "FC-1-299")).toMatchObject({ invoiceNumber: "FC-1-299", payments: [] });
  });
});

describe("ImportSiigoPurchasesUseCase", () => {
  it("creates purchases with their payments, creates the employee as supplier and skips already imported ones", async () => {
    const created: ImportedPurchaseData[] = [];
    const store: ISiigoPurchaseImportStore = {
      loadEntries: async () => [fc, ds, rp],
      existingPurchaseNumbers: async () => new Set<string>(),
      createImported: async (d) => void created.push(d),
    };
    const directory = {
      loadIndex: async () => ({ customers: new Map(), suppliers: new Map(), employees: new Map(), companyDocument: null }),
      createCustomer: vi.fn(),
      createSupplier: vi.fn(async () => "sup-ana"),
    };
    const audit = { record: vi.fn(async () => {}) };
    const uc = new ImportSiigoPurchasesUseCase(store, directory, audit);

    const dry = await uc.execute({ dryRun: true }, { userId: "u1" });
    expect(dry).toMatchObject({ purchases: 2, created: 2, payments: 1, openPayables: 2, openBalance: 670726, suppliersCreated: 1 });
    expect(created).toHaveLength(0);

    const real = await uc.execute({ dryRun: false }, { userId: "u1" });
    expect(real.created).toBe(2);
    expect(created.find((c) => c.externalNumber === "DS-1-15")!.supplierId).toBe("sup-ana");
    expect(audit.record).toHaveBeenCalledOnce();

    store.existingPurchaseNumbers = async () => new Set(["FC-1-300", "DS-1-15"]);
    expect(await uc.execute({ dryRun: false }, { userId: "u1" })).toMatchObject({ created: 0, alreadyImported: 2 });
  });
});
