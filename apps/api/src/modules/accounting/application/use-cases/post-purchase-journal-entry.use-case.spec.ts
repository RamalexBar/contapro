import { describe, expect, it } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { AccountRecord, CreateAccountData, IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { FinancialPeriodRecord, IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { CostCenterRecord, ICostCenterRepository } from "../../domain/cost-center.repository";
import type { CreateJournalEntryData, IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { PostJournalEntryUseCase } from "./post-journal-entry.use-case";
import { PostPurchaseJournalEntryUseCase } from "./post-purchase-journal-entry.use-case";
import { retefuenteAccountForConcept, sumRetefuenteByAccount } from "../retefuente-accounts";

class FakeFinancialPeriodRepository implements IFinancialPeriodRepository {
  async list(): Promise<FinancialPeriodRecord[]> {
    return [];
  }
  async findClosed(): Promise<FinancialPeriodRecord | null> {
    return null;
  }
  close(): Promise<FinancialPeriodRecord> {
    throw new Error("not used in this spec");
  }
  reopen(): Promise<FinancialPeriodRecord> {
    throw new Error("not used in this spec");
  }
}

class FakeCostCenterRepository implements ICostCenterRepository {
  create(): Promise<CostCenterRecord> {
    throw new Error("not used in this spec");
  }
  list(): Promise<CostCenterRecord[]> {
    throw new Error("not used in this spec");
  }
  findByIdOrThrow(): Promise<CostCenterRecord> {
    throw new Error("not used in this spec");
  }
  update(): Promise<CostCenterRecord> {
    throw new Error("not used in this spec");
  }
  deactivate(): Promise<CostCenterRecord> {
    throw new Error("not used in this spec");
  }
}

class FakeJournalEntryRepository implements IJournalEntryRepository {
  async createCorrection(): Promise<never> {
    throw new Error("not used in this spec");
  }
  entries: JournalEntryRecord[] = [];

  async create(data: CreateJournalEntryData): Promise<JournalEntryRecord> {
    const entry: JournalEntryRecord = {
      id: `entry-${this.entries.length + 1}`,
      number: this.entries.length + 1,
      date: data.date,
      description: data.description,
      type: data.type,
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      status: "DRAFT",
      createdByUserId: data.createdByUserId,
      postedAt: null,
      costCenterId: data.costCenterId ?? null,
      lines: data.lines.map((l, i) => ({ id: `line-${i}`, accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description ?? null })),
    };
    this.entries.push(entry);
    return entry;
  }
  async list(): Promise<JournalEntryRecord[]> {
    return this.entries;
  }
  async findByIdOrThrow(id: string): Promise<JournalEntryRecord> {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) throw new Error("not found");
    return entry;
  }
  async updateStatus(id: string, status: string): Promise<JournalEntryRecord> {
    const entry = await this.findByIdOrThrow(id);
    entry.status = status;
    return entry;
  }
  async listPostedLines() {
    return [];
  }
  async hasDraftEntriesInPeriod(): Promise<boolean> {
    return false;
  }
  async findBySource(sourceType: string, sourceId: string): Promise<JournalEntryRecord | null> {
    return this.entries.find((e) => e.sourceType === sourceType && e.sourceId === sourceId) ?? null;
  }
}

class FakeChartOfAccountsRepository implements IChartOfAccountsRepository {
  accounts: AccountRecord[] = [];
  async create(data: CreateAccountData): Promise<AccountRecord> {
    const account: AccountRecord = { id: `acc-${data.code}`, parentId: null, level: 1, isActive: true, acceptsEntries: true, ...data };
    this.accounts.push(account);
    return account;
  }
  async list(): Promise<AccountRecord[]> {
    return this.accounts;
  }
  async findByCode(code: string): Promise<AccountRecord | null> {
    return this.accounts.find((a) => a.code === code) ?? null;
  }
  async findByIdOrThrow(id: string): Promise<AccountRecord> {
    const account = this.accounts.find((a) => a.id === id);
    if (!account) throw new Error("not found");
    return account;
  }
  async upsertByCode(data: CreateAccountData): Promise<AccountRecord> {
    return (await this.findByCode(data.code)) ?? this.create(data);
  }
  async resolvePostingAccount(data: CreateAccountData): Promise<AccountRecord> {
    let current = await this.upsertByCode(data);
    for (;;) {
      const children = this.accounts.filter((a) => a.parentId === current.id);
      if (children.length !== 1) return current;
      current = children[0];
    }
  }
  async setActive(id: string, isActive: boolean): Promise<AccountRecord> {
    const account = await this.findByIdOrThrow(id);
    account.isActive = isActive;
    return account;
  }
  async disableDirectEntries(id: string): Promise<AccountRecord> {
    const account = await this.findByIdOrThrow(id);
    account.acceptsEntries = false;
    return account;
  }
  async enableDirectEntries(id: string): Promise<AccountRecord> {
    const account = await this.findByIdOrThrow(id);
    account.acceptsEntries = true;
    return account;
  }
  async update(id: string, data: { name: string }): Promise<AccountRecord> {
    const account = await this.findByIdOrThrow(id);
    account.name = data.name;
    return account;
  }
}

class FakeAuditLogRepository implements IAuditLogRepository {
  entries: CreateAuditLogInput[] = [];
  async create(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    this.entries.push(input);
    return { id: `audit-${this.entries.length}`, metadata: input.metadata ?? null, createdAt: new Date(), ...input };
  }
  async list(): Promise<AuditLogEntry[]> {
    return [];
  }
}

function withTenantContext<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run(
    { companyId: "company-1", branchId: null, userId: "user-1", roles: [], permissions: new Set() },
    fn
  );
}

function makeUseCase() {
  const accountRepo = new FakeChartOfAccountsRepository();
  const journalRepo = new FakeJournalEntryRepository();
  const auditService = new AuditService(new FakeAuditLogRepository());
  const createEntry = new CreateJournalEntryUseCase(
    journalRepo,
    accountRepo,
    new FakeFinancialPeriodRepository(),
    new FakeCostCenterRepository(),
    auditService
  );
  const postEntry = new PostJournalEntryUseCase(journalRepo, auditService);
  return { useCase: new PostPurchaseJournalEntryUseCase(accountRepo, createEntry, postEntry), journalRepo, accountRepo };
}

const NO_WITHHOLDINGS = { RETEFUENTE: 0, RETEICA: 0, RETEIVA: 0 } as const;

describe("PostPurchaseJournalEntryUseCase", () => {
  it("does not post anything when the purchase total is zero", async () => {
    const { useCase, journalRepo } = makeUseCase();

    const entry = await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-1",
        branchId: "branch-1",
        date: new Date("2026-08-05"),
        invoiceNumber: "F-1",
        subtotal: 0,
        taxTotal: 0,
        total: 0,
        retentionTotal: 0,
        withholdingsByType: NO_WITHHOLDINGS,
      })
    );

    expect(entry).toBeNull();
    expect(journalRepo.entries).toHaveLength(0);
  });

  it("credits Proveedores by the full total when there is no retention (baseline)", async () => {
    const { useCase, journalRepo } = makeUseCase();

    await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-1",
        branchId: "branch-1",
        date: new Date("2026-08-05"),
        invoiceNumber: "F-1",
        subtotal: 100_000,
        taxTotal: 19_000,
        total: 119_000,
        retentionTotal: 0,
        withholdingsByType: NO_WITHHOLDINGS,
      })
    );

    const lines = journalRepo.entries[0].lines;
    expect(lines.find((l) => l.accountId === "acc-1435")).toMatchObject({ debit: 100_000, credit: 0 });
    expect(lines.find((l) => l.accountId === "acc-2408")).toMatchObject({ debit: 19_000, credit: 0 });
    expect(lines.find((l) => l.accountId === "acc-2205")).toMatchObject({ debit: 0, credit: 119_000 });
    expect(lines.some((l) => l.accountId.startsWith("acc-2365") || l.accountId.startsWith("acc-2368") || l.accountId.startsWith("acc-2367"))).toBe(false);
  });

  it("credits the retention-liability account and reduces the Proveedores credit by the retained amount", async () => {
    const { useCase, journalRepo } = makeUseCase();

    await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-1",
        branchId: "branch-1",
        date: new Date("2026-08-05"),
        invoiceNumber: "F-1",
        subtotal: 100_000,
        taxTotal: 19_000,
        total: 119_000,
        retentionTotal: 4_000,
        withholdingsByType: { RETEFUENTE: 2_500, RETEICA: 1_500, RETEIVA: 0 },
      })
    );

    const lines = journalRepo.entries[0].lines;
    // proveedores neto = 119000 - 4000
    expect(lines.find((l) => l.accountId === "acc-2205")).toMatchObject({ debit: 0, credit: 115_000 });
    expect(lines.find((l) => l.accountId === "acc-236540")).toMatchObject({ debit: 0, credit: 2_500 });
    expect(lines.find((l) => l.accountId === "acc-236801")).toMatchObject({ debit: 0, credit: 1_500 });
    expect(lines.find((l) => l.accountId === "acc-236705")).toBeUndefined();
    const totalDebit = lines.reduce((sum, l) => sum + l.debit, 0);
    const totalCredit = lines.reduce((sum, l) => sum + l.credit, 0);
    expect(totalDebit).toBe(totalCredit);
    expect(totalCredit).toBe(119_000);
  });

  it("posts each retefuente to its PUC subaccount when retefuenteByAccount is given", async () => {
    const { useCase, journalRepo } = makeUseCase();
    const services = sumRetefuenteByAccount([
      { type: "RETEFUENTE", amount: 48_000, accountCode: retefuenteAccountForConcept("RF-SERVICIOS").code },
      { type: "RETEFUENTE", amount: 1_500, accountCode: retefuenteAccountForConcept("RF-TRANSPORTE-CARGA").code },
      { type: "RETEFUENTE", amount: 20_000, accountCode: retefuenteAccountForConcept("RF-ARRIENDO-MUEBLES").code },
    ]);

    await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-2",
        branchId: "branch-1",
        date: new Date("2026-12-15"),
        invoiceNumber: "DS-1",
        subtotal: 1_000_000,
        taxTotal: 0,
        total: 1_000_000,
        retentionTotal: 69_500,
        withholdingsByType: { RETEFUENTE: 69_500, RETEICA: 0, RETEIVA: 0 },
        retefuenteByAccount: services,
      })
    );

    const lines = journalRepo.entries[0].lines;
    expect(lines.find((l) => l.accountId === "acc-236525")).toMatchObject({ credit: 49_500 });
    expect(lines.find((l) => l.accountId === "acc-236530")).toMatchObject({ credit: 20_000 });
    expect(lines.find((l) => l.accountId === "acc-236540")).toBeUndefined();
    expect(lines.find((l) => l.accountId === "acc-2205")).toMatchObject({ credit: 930_500 });
    expect(lines.reduce((s, l) => s + l.debit, 0)).toBe(lines.reduce((s, l) => s + l.credit, 0));
  });
});

describe("PostPurchaseJournalEntryUseCase — multi-moneda informativa (item 33 de docs/ALCANCE.md)", () => {
  it("keeps the plain description when currency is omitted or COP", async () => {
    const { useCase, journalRepo } = makeUseCase();

    await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-1",
        branchId: "branch-1",
        date: new Date("2026-08-05"),
        invoiceNumber: "F-1",
        subtotal: 100_000,
        taxTotal: 19_000,
        total: 119_000,
        retentionTotal: 0,
        withholdingsByType: NO_WITHHOLDINGS,
      })
    );

    expect(journalRepo.entries[0].description).toBe("Compra factura F-1");
  });

  it("annotates the description with the foreign currency and TRM, leaving debit/credit amounts in COP", async () => {
    const { useCase, journalRepo } = makeUseCase();

    await withTenantContext(() =>
      useCase.execute({
        purchaseId: "purchase-1",
        branchId: "branch-1",
        date: new Date("2026-08-05"),
        invoiceNumber: "F-1",
        subtotal: 100_000,
        taxTotal: 19_000,
        total: 119_000,
        retentionTotal: 0,
        withholdingsByType: NO_WITHHOLDINGS,
        currency: "USD",
        exchangeRate: 4200,
      })
    );

    const entry = journalRepo.entries[0];
    expect(entry.description).toBe("Compra factura F-1 (USD 28.33 @ TRM 4200)");
    const lines = entry.lines;
    expect(lines.find((l) => l.accountId === "acc-1435")).toMatchObject({ debit: 100_000, credit: 0 });
    expect(lines.find((l) => l.accountId === "acc-2205")).toMatchObject({ debit: 0, credit: 119_000 });
  });
});

describe("PostPurchaseJournalEntryUseCase — «Ver contabilizacion» (cuentas cambiadas a mano)", () => {
  const INPUT = {
    purchaseId: "purchase-1",
    branchId: "branch-1",
    date: new Date("2026-12-18"),
    invoiceNumber: "DS-19",
    subtotal: 240_000,
    taxTotal: 0,
    total: 240_000,
    retentionTotal: 2_400,
    withholdingsByType: { RETEFUENTE: 0, RETEICA: 2_400, RETEIVA: 0 },
    destinationLines: [{ account: { code: "51355021", name: "Transporte" }, amount: 240_000, description: "Transporte obra" }],
  };

  it("buildLines returns the same lines execute posts, with a key per line", async () => {
    const { useCase, journalRepo } = makeUseCase();
    const preview = await withTenantContext(() => useCase.buildLines(INPUT));
    await withTenantContext(() => useCase.execute(INPUT));

    expect(preview.map((l) => l.key)).toEqual(["gasto:0", "pagar", "ret:RETEICA"]);
    expect(preview.map(({ accountId, debit, credit }) => ({ accountId, debit, credit }))).toEqual(
      journalRepo.entries[0].lines.map(({ accountId, debit, credit }) => ({ accountId, debit, credit }))
    );
    expect(preview.find((l) => l.key === "pagar")).toMatchObject({ accountCode: "2205", credit: 237_600 });
  });

  it("posts to the accounts chosen by hand, keeping the amounts", async () => {
    const { useCase, journalRepo, accountRepo } = makeUseCase();
    const caja = await accountRepo.create({ code: "229999", name: "Caja general", type: "LIABILITY" });

    await withTenantContext(() => useCase.execute({ ...INPUT, accountOverrides: { pagar: caja.id } }));

    const lines = journalRepo.entries[0].lines;
    expect(lines.find((l) => l.accountId === caja.id)).toMatchObject({ debit: 0, credit: 237_600 });
    expect(lines.some((l) => l.accountId === "acc-2205")).toBe(false);
  });

  it("rejects an account that does not take entries and a line that no longer exists", async () => {
    const { useCase, accountRepo } = makeUseCase();
    const parent = await accountRepo.create({ code: "2335", name: "Costos y gastos por pagar", type: "LIABILITY" });
    parent.acceptsEntries = false;

    await expect(withTenantContext(() => useCase.buildLines({ ...INPUT, accountOverrides: { pagar: parent.id } }))).rejects.toThrow(/no recibe movimientos/);
    await expect(withTenantContext(() => useCase.buildLines({ ...INPUT, accountOverrides: { "ret:RETEIVA": parent.id } }))).rejects.toThrow(/Ver contabilizacion/);
  });
});
