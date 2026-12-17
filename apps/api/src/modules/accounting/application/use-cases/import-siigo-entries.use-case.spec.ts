import type { ImportSiigoEntriesInput } from "@erp/shared-types";
import { describe, expect, it } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { AccountRecord, IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { ICostCenterRepository } from "../../domain/cost-center.repository";
import type { FinancialPeriodRecord, IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { CreateJournalEntryData, IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";
import type { ISiigoThirdPartyDirectory, SiigoThirdPartyIndex } from "../../domain/siigo-third-party-directory";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { ImportSiigoEntriesUseCase, roleFor } from "./import-siigo-entries.use-case";

const account = (id: string, code: string, type: AccountRecord["type"], extra: Partial<AccountRecord> = {}): AccountRecord => ({
  id,
  code,
  name: code,
  type,
  parentId: null,
  level: 4,
  isActive: true,
  acceptsEntries: true,
  ...extra,
});

class FakeChartRepo implements Partial<IChartOfAccountsRepository> {
  accounts = [
    account("caja", "11050501", "ASSET"),
    account("gasto", "51952501", "EXPENSE"),
    account("iva", "24081001", "LIABILITY"),
    account("cxp", "22050501", "LIABILITY"),
    account("cxc", "13050501", "ASSET"),
    account("ingreso", "41350101", "INCOME"),
    account("capital", "31050501", "EQUITY"),
    // Cuenta de agrupacion: un comprobante manual no puede usarla, el historico de Siigo si.
    account("grupo", "1105", "ASSET", { acceptsEntries: false }),
  ];
  async list() {
    return this.accounts;
  }
  async findByIdOrThrow(id: string) {
    const found = this.accounts.find((a) => a.id === id);
    if (!found) throw new Error("not found");
    return found;
  }
}

class FakeJournalRepo implements Partial<IJournalEntryRepository> {
  entries: (JournalEntryRecord & { rawLines: CreateJournalEntryData["lines"] })[] = [];
  async create(data: CreateJournalEntryData): Promise<JournalEntryRecord> {
    const entry = {
      id: `e${this.entries.length + 1}`,
      number: this.entries.length + 1,
      date: data.date,
      description: data.description,
      type: data.type,
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      status: "DRAFT",
      createdByUserId: data.createdByUserId,
      postedAt: null,
      costCenterId: null,
      lines: data.lines.map((l, i) => ({ id: `l${i}`, accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description ?? null })),
      rawLines: data.lines,
    };
    this.entries.push(entry);
    return entry;
  }
  async updateStatus(id: string, status: string, postedAt?: Date) {
    const entry = this.entries.find((e) => e.id === id)!;
    entry.status = status;
    entry.postedAt = postedAt ?? null;
    return entry;
  }
  async findBySource(sourceType: string, sourceId: string) {
    return this.entries.find((e) => e.sourceType === sourceType && e.sourceId === sourceId && e.status !== "VOID") ?? null;
  }
}

class FakeDirectory implements ISiigoThirdPartyDirectory {
  created: { role: string; document: string; name: string }[] = [];
  index: SiigoThirdPartyIndex = {
    customers: new Map([["800111222", "cust-existing"]]),
    suppliers: new Map(),
    employees: new Map([["1088000111", "emp-1"]]),
    companyDocument: "900438286",
  };
  async loadIndex() {
    return { ...this.index, customers: new Map(this.index.customers), suppliers: new Map(this.index.suppliers) };
  }
  async createCustomer(data: { document: string; name: string }) {
    this.created.push({ role: "Customer", ...data });
    return `cust-${data.document}`;
  }
  async createSupplier(data: { document: string; name: string }) {
    this.created.push({ role: "Supplier", ...data });
    return `sup-${data.document}`;
  }
}

class FakePeriods implements IFinancialPeriodRepository {
  closed: FinancialPeriodRecord | null = null;
  async list() {
    return [];
  }
  async findClosed(year: number, month: number) {
    return this.closed && this.closed.year === year && this.closed.month === month ? this.closed : null;
  }
  close(): Promise<FinancialPeriodRecord> {
    throw new Error("not used");
  }
  reopen(): Promise<FinancialPeriodRecord> {
    throw new Error("not used");
  }
}

class FakeAudit implements IAuditLogRepository {
  entries: CreateAuditLogInput[] = [];
  async create(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    this.entries.push(input);
    return { id: "a", metadata: null, createdAt: new Date(), ...input };
  }
  async list() {
    return [];
  }
}

function setup() {
  const chart = new FakeChartRepo();
  const journal = new FakeJournalRepo();
  const directory = new FakeDirectory();
  const periods = new FakePeriods();
  const audit = new FakeAudit();
  const auditService = new AuditService(audit);
  const create = new CreateJournalEntryUseCase(
    journal as unknown as IJournalEntryRepository,
    chart as unknown as IChartOfAccountsRepository,
    periods,
    {} as ICostCenterRepository,
    auditService
  );
  const useCase = new ImportSiigoEntriesUseCase(
    chart as unknown as IChartOfAccountsRepository,
    journal as unknown as IJournalEntryRepository,
    create,
    directory,
    auditService
  );
  const run = (input: Partial<ImportSiigoEntriesInput> & Pick<ImportSiigoEntriesInput, "entries">) =>
    tenantStorage.run({ companyId: "c1", branchId: null, userId: "u1", roles: [], permissions: new Set() }, () =>
      useCase.execute({ dryRun: false, ...input })
    );
  return { run, journal, directory, periods, audit };
}

const PURCHASE: ImportSiigoEntriesInput["entries"][number] = {
  reference: "FC-1-305",
  date: "2026-01-24",
  lines: [
    { accountCode: "51952501", debit: 21848.74, credit: 0, thirdPartyDocument: "1002655703", thirdPartyName: "JENNY LONDONO", description: "Aseo" },
    { accountCode: "24081001", debit: 4151.26, credit: 0, thirdPartyDocument: "1002655703", thirdPartyName: "JENNY LONDONO" },
    { accountCode: "22050501", debit: 0, credit: 26000, thirdPartyDocument: "1002655703", thirdPartyName: "JENNY LONDONO" },
  ],
};

describe("ImportSiigoEntriesUseCase", () => {
  it("crea el comprobante contabilizado, con su numero de Siigo y el proveedor nuevo en cada linea", async () => {
    const { run, journal, directory, audit } = setup();

    const result = await run({ entries: [PURCHASE] });

    expect(result).toMatchObject({ created: 1, alreadyImported: 0, suppliersCreated: 1, customersCreated: 0, errors: [] });
    const entry = journal.entries[0]!;
    expect(entry).toMatchObject({ status: "POSTED", type: "SIIGO", sourceType: "SiigoImport", sourceId: "FC-1-305" });
    expect(entry.date.toISOString()).toBe("2026-01-24T12:00:00.000Z");
    expect(entry.rawLines.every((l) => l.thirdPartyType === "Supplier" && l.thirdPartyId === "sup-1002655703")).toBe(true);
    expect(directory.created).toEqual([{ role: "Supplier", document: "1002655703", name: "JENNY LONDONO" }]);
    expect(audit.entries.filter((a) => a.action === "SIIGO_ENTRIES_IMPORTED")).toHaveLength(1);
  });

  it("no duplica si se importa el mismo archivo dos veces", async () => {
    const { run, journal } = setup();
    await run({ entries: [PURCHASE] });

    const second = await run({ entries: [PURCHASE] });

    expect(second).toMatchObject({ created: 0, alreadyImported: 1, suppliersCreated: 0 });
    expect(journal.entries).toHaveLength(1);
  });

  it("dryRun cuenta lo que haria sin crear comprobantes ni terceros", async () => {
    const { run, journal, directory } = setup();

    const result = await run({ dryRun: true, entries: [PURCHASE] });

    expect(result).toMatchObject({ dryRun: true, created: 1, suppliersCreated: 1 });
    expect(journal.entries).toHaveLength(0);
    expect(directory.created).toHaveLength(0);
  });

  it("si falta una cuenta no aplica nada y la informa", async () => {
    const { run, journal } = setup();
    const entry = { ...PURCHASE, lines: [...PURCHASE.lines.slice(0, 2), { accountCode: "23652501", debit: 0, credit: 26000 }] };

    const result = await run({ entries: [entry] });

    expect(result.missingAccounts).toEqual(["23652501"]);
    expect(result.created).toBe(0);
    expect(journal.entries).toHaveLength(0);
  });

  it("usa cliente existente en ventas, empleado por documento y nada para el NIT propio", async () => {
    const { run, journal, directory } = setup();
    const sale = {
      reference: "FV-1-10",
      date: "2026-02-03",
      lines: [
        { accountCode: "13050501", debit: 1000, credit: 0, thirdPartyDocument: "800111222-1", thirdPartyName: "CLIENTE SA" },
        { accountCode: "41350101", debit: 0, credit: 1000, thirdPartyDocument: "800111222", thirdPartyName: "CLIENTE SA" },
      ],
    };
    const adjustment = {
      reference: "CC-100-3",
      date: "2026-02-04",
      lines: [
        { accountCode: "11050501", debit: 500, credit: 0, thirdPartyDocument: "1088000111", thirdPartyName: "EMPLEADO" },
        { accountCode: "31050501", debit: 0, credit: 500, thirdPartyDocument: "900438286", thirdPartyName: "TECNINACIONAL" },
      ],
    };

    const result = await run({ entries: [sale, adjustment] });

    expect(result).toMatchObject({ created: 2, customersCreated: 0, suppliersCreated: 0 });
    expect(directory.created).toHaveLength(0);
    expect(journal.entries[0]!.rawLines.map((l) => l.thirdPartyId)).toEqual(["cust-existing", "cust-existing"]);
    expect(journal.entries[1]!.rawLines.map((l) => [l.thirdPartyType, l.thirdPartyId])).toEqual([
      ["Employee", "emp-1"],
      [undefined, undefined],
    ]);
  });

  it("omite lineas en cero, ajusta el centavo de redondeo y acepta cuentas de agrupacion", async () => {
    const { run, journal } = setup();
    const entry = {
      reference: "FV-2-3",
      date: "2021-03-01",
      lines: [
        { accountCode: "1105", debit: 9327.294, credit: 0 },
        { accountCode: "41350101", debit: 0, credit: 7838.06 },
        { accountCode: "24081001", debit: 0, credit: 1489.225 },
        { accountCode: "51952501", debit: 0, credit: 0 },
      ],
    };

    const result = await run({ entries: [entry] });

    expect(result.errors).toEqual([]);
    const lines = journal.entries[0]!.rawLines;
    expect(lines).toHaveLength(3);
    expect(lines.reduce((s, l) => s + l.debit, 0)).toBeCloseTo(lines.reduce((s, l) => s + l.credit, 0), 2);
  });

  it("reporta por comprobante los que no se pueden crear (periodo cerrado, descuadre) y sigue con los demas", async () => {
    const { run, periods, journal } = setup();
    periods.closed = { id: "p", year: 2026, month: 1, status: "CLOSED", closedAt: new Date() };
    const unbalanced = {
      reference: "CC-1-9",
      date: "2026-03-01",
      lines: [
        { accountCode: "11050501", debit: 100, credit: 0 },
        { accountCode: "41350101", debit: 0, credit: 90 },
      ],
    };
    const ok = { ...PURCHASE, reference: "FC-1-400", date: "2026-03-02" };

    const result = await run({ entries: [PURCHASE, unbalanced, ok] });

    expect(result.created).toBe(1);
    expect(result.errors.map((e) => e.reference)).toEqual(["FC-1-305", "CC-1-9"]);
    expect(result.errors[0]!.message).toMatch(/cerrado/);
    expect(journal.entries.map((e) => e.sourceId)).toEqual(["FC-1-400"]);
  });
});

describe("roleFor", () => {
  it("decide cliente o proveedor por tipo de comprobante y, en comprobantes contables, por cuenta", () => {
    expect(roleFor("FV-1-1", "11050501")).toBe("Customer");
    expect(roleFor("RC-1-1", "11050501")).toBe("Customer");
    expect(roleFor("FC-1-1", "13050501")).toBe("Supplier");
    expect(roleFor("RP-999-8", "11050501")).toBe("Supplier");
    expect(roleFor("DS-1-2", "22050501")).toBe("Supplier");
    expect(roleFor("CC-100-3", "13050501")).toBe("Customer");
    expect(roleFor("CC-100-3", "28050501")).toBe("Customer");
    expect(roleFor("CC-100-3", "51952501")).toBe("Supplier");
  });
});
