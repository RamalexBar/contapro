import { describe, expect, it } from "vitest";
import type { SiigoInvoiceInput } from "@erp/shared-types";
import type { AuditService } from "../../../audit/application/audit.service";
import type { ISiigoThirdPartyDirectory, SiigoThirdPartyIndex } from "../../../accounting/domain/siigo-third-party-directory";
import type { ImportedInvoiceData, ISiigoInvoiceImportStore } from "../../domain/siigo-invoice-import.store";
import { cleanSiigoText, ImportSiigoInvoicesUseCase } from "./import-siigo-invoices.use-case";

class FakeStore implements ISiigoInvoiceImportStore {
  created: ImportedInvoiceData[] = [];
  constructor(private readonly existing: string[] = [], private readonly journals: Record<string, string> = {}) {}
  async existingExternalNumbers(refs: string[]) {
    return new Set(refs.filter((r) => this.existing.includes(r)));
  }
  async journalEntryIdsByReference(refs: string[]) {
    return new Map(refs.filter((r) => this.journals[r]).map((r) => [r, this.journals[r]!]));
  }
  async createImported(data: ImportedInvoiceData) {
    this.created.push(data);
  }
}

class FakeDirectory implements ISiigoThirdPartyDirectory {
  createdCustomers: string[] = [];
  constructor(private readonly customers: Record<string, string> = {}) {}
  async loadIndex(): Promise<SiigoThirdPartyIndex> {
    return { customers: new Map(Object.entries(this.customers)), suppliers: new Map(), employees: new Map(), companyDocument: null };
  }
  async createCustomer(data: { document: string; name: string }) {
    this.createdCustomers.push(data.document);
    return `new-${data.document}`;
  }
  async createSupplier(): Promise<string> {
    throw new Error("not used");
  }
}

const audit = { record: async () => undefined } as unknown as AuditService;
const ctx = { branchId: "b1", userId: "u1" };

// FV-3-561 real de TecniNacional (AIU: IVA solo sobre la utilidad).
const fv561: SiigoInvoiceInput = {
  reference: "FV-3-561",
  issueDate: "2026-05-04",
  dueDate: "2026-05-04",
  customerDocument: "901780844",
  customerName: "INPUT.CO SAS",
  sellerName: "JULIAN FRANCO",
  paymentMethodName: "DaviBank",
  total: 6_324_273.14,
  items: [
    { description: "Construcción MAMPARA ang 1-1/4&amp;quot; x 3/16&quot;", quantity: 31.8, unitPrice: 18_000, discount: 0, taxPercent: 0, taxAmount: 0, total: 572_400 },
    { description: "Resto de la obra", quantity: 1, unitPrice: 5_127_710, discount: 0, taxPercent: 0, taxAmount: 0, total: 5_127_710 },
    { description: "Administración - Imprevistos 5%", quantity: 1, unitPrice: 285_006, discount: 0, taxPercent: 0, taxAmount: 0, total: 285_006 },
    { description: "Utilidad 5%", quantity: 1, unitPrice: 285_006, discount: 0, taxPercent: 19, taxAmount: 54_151.14, total: 339_157.14 },
  ],
};
const fv562: SiigoInvoiceInput = { ...fv561, reference: "FV-3-562", issueDate: "2026-10-28", dueDate: "2026-11-27", customerDocument: "900941918-1", customerName: "FORTAL S.A.S", total: 1 };

describe("ImportSiigoInvoicesUseCase", () => {
  it("creates the invoice linked to its Siigo journal entry, with CUFE, seller and exact totals", async () => {
    const store = new FakeStore([], { "FV-3-561": "je-561" });
    const directory = new FakeDirectory({ "901780844": "cust-input" });
    const result = await new ImportSiigoInvoicesUseCase(store, directory, audit).execute(
      { invoices: [fv561], cufes: [{ reference: "FV-3-561", cufe: "5b1194c3417bf3944f0fc345c7d8bdb4877d7c5e", dianNumber: "FE561" }], cufeListComplete: false, dryRun: false },
      ctx
    );
    expect(result).toMatchObject({ created: 1, withCufe: 1, withoutJournal: [], notSent: [], totalMismatches: [], customersCreated: 0 });
    const inv = store.created[0]!;
    expect(inv).toMatchObject({
      customerId: "cust-input",
      journalEntryId: "je-561",
      externalNumber: "FV-3-561",
      dianNumber: "FE561",
      importedDianStatus: "ACCEPTED",
      externalSellerName: "JULIAN FRANCO",
      subtotal: 6_270_122,
      taxTotal: 54_151.14,
      total: 6_324_273.14,
      paymentForm: "CASH",
      paymentMethod: "TRANSFER",
    });
    expect(inv.items[0]!.description).toBe('Construcción MAMPARA ang 1-1/4" x 3/16"');
    expect(inv.items[3]).toMatchObject({ taxPercent: 19, taxType: "IVA", unitPrice: 285_006 });
  });

  it("marks an invoice inside the CUFE range but missing from it as never sent, and creates its customer", async () => {
    const store = new FakeStore();
    const directory = new FakeDirectory();
    const result = await new ImportSiigoInvoicesUseCase(store, directory, audit).execute(
      {
        invoices: [fv562],
        cufes: [
          { reference: "FV-3-559", cufe: "a".repeat(40) },
          { reference: "FV-3-563", cufe: "b".repeat(40) },
        ],
        cufeListComplete: false,
        dryRun: false,
      },
      ctx
    );
    expect(result.notSent).toEqual(["FV-3-562"]);
    expect(result.withoutJournal).toEqual(["FV-3-562"]);
    expect(result.totalMismatches).toHaveLength(1);
    expect(directory.createdCustomers).toEqual(["900941918"]);
    expect(store.created[0]).toMatchObject({ importedDianStatus: "NOT_SENT", paymentForm: "CREDIT", paymentMethod: null, cufe: null });
  });

  it("with a complete CUFE list, an invoice after the last CUFE is also never sent", async () => {
    const store = new FakeStore();
    const result = await new ImportSiigoInvoicesUseCase(store, new FakeDirectory(), audit).execute(
      { invoices: [fv562], cufes: [{ reference: "FV-3-561", cufe: "a".repeat(40) }], cufeListComplete: true, dryRun: false },
      ctx
    );
    expect(result.notSent).toEqual(["FV-3-562"]);
    const partial = await new ImportSiigoInvoicesUseCase(new FakeStore(), new FakeDirectory(), audit).execute(
      { invoices: [fv562], cufes: [{ reference: "FV-3-561", cufe: "a".repeat(40) }], cufeListComplete: false, dryRun: true },
      ctx
    );
    expect(partial.notSent).toEqual([]);
  });

  it("does not duplicate and writes nothing on dry run", async () => {
    const store = new FakeStore(["FV-3-561"]);
    const directory = new FakeDirectory();
    const result = await new ImportSiigoInvoicesUseCase(store, directory, audit).execute(
      { invoices: [fv561, fv562, fv562], cufes: [], cufeListComplete: false, dryRun: true },
      ctx
    );
    expect(result).toMatchObject({ total: 3, created: 1, alreadyImported: 2, customersCreated: 1, notSent: [] });
    expect(store.created).toHaveLength(0);
    expect(directory.createdCustomers).toHaveLength(0);
  });

  it("cleans Siigo's double-escaped text", () => {
    expect(cleanSiigoText("Industria &amp;amp; Comercio  1/2&quot; x 6&quot;")).toBe('Industria & Comercio 1/2" x 6"');
  });
});
