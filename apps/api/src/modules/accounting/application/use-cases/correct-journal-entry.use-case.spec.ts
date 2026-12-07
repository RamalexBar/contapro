import { describe, expect, it } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { AccountRecord, IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { ICostCenterRepository } from "../../domain/cost-center.repository";
import type { FinancialPeriodRecord, IFinancialPeriodRepository } from "../../domain/financial-period.repository";
import type { CreateJournalEntryData, IJournalEntryRepository, JournalEntryRecord } from "../../domain/journal-entry.repository";
import { CorrectJournalEntryUseCase } from "./correct-journal-entry.use-case";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { VoidJournalEntryUseCase } from "./void-journal-entry.use-case";

const ACCOUNTS: AccountRecord[] = [
  { id: "caja", code: "110505", name: "Caja", type: "ASSET", parentId: null, level: 4, isActive: true, acceptsEntries: true },
  { id: "papeleria", code: "513530", name: "Papeleria", type: "EXPENSE", parentId: null, level: 4, isActive: true, acceptsEntries: true },
  { id: "diversos", code: "519595", name: "Diversos", type: "EXPENSE", parentId: null, level: 4, isActive: true, acceptsEntries: true },
  { id: "grupo", code: "5135", name: "Servicios", type: "EXPENSE", parentId: null, level: 2, isActive: true, acceptsEntries: false },
];

class FakeJournalRepo implements Partial<IJournalEntryRepository> {
  entries: JournalEntryRecord[] = [];
  add(partial: Partial<JournalEntryRecord> & Pick<JournalEntryRecord, "lines">): JournalEntryRecord {
    const entry: JournalEntryRecord = {
      id: `e${this.entries.length + 1}`,
      number: this.entries.length + 1,
      date: new Date("2026-11-10T12:00:00Z"),
      description: "Compra papeleria",
      type: "MANUAL",
      sourceType: null,
      sourceId: null,
      status: "POSTED",
      createdByUserId: "user-1",
      postedAt: new Date(),
      costCenterId: null,
      branchId: null,
      correctsEntryId: null,
      correctedByEntryId: null,
      ...partial,
    };
    this.entries.push(entry);
    return entry;
  }
  async findByIdOrThrow(id: string): Promise<JournalEntryRecord> {
    const e = this.entries.find((x) => x.id === id);
    if (!e) throw new Error("not found");
    return e;
  }
  async updateStatus(id: string, status: string): Promise<JournalEntryRecord> {
    const e = await this.findByIdOrThrow(id);
    e.status = status;
    return e;
  }
  async createCorrection(originalId: string, data: CreateJournalEntryData): Promise<JournalEntryRecord> {
    const original = await this.findByIdOrThrow(originalId);
    const created = this.add({
      date: data.date,
      description: data.description,
      type: data.type,
      sourceType: data.sourceType ?? null,
      sourceId: data.sourceId ?? null,
      branchId: data.branchId ?? null,
      costCenterId: data.costCenterId ?? null,
      correctsEntryId: originalId,
      lines: data.lines.map((l, i) => ({ id: `l${i}`, accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description ?? null })),
    });
    original.status = "VOID";
    original.correctedByEntryId = created.id;
    return created;
  }
}

class FakePeriods implements IFinancialPeriodRepository {
  closedMonth: number | null = null;
  async list(): Promise<FinancialPeriodRecord[]> {
    return [];
  }
  async findClosed(year: number, month: number): Promise<FinancialPeriodRecord | null> {
    return month === this.closedMonth ? ({ year, month } as FinancialPeriodRecord) : null;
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
    return { id: "a", metadata: input.metadata ?? null, createdAt: new Date(), ...input };
  }
  async list(): Promise<AuditLogEntry[]> {
    return [];
  }
}

function setup() {
  const repo = new FakeJournalRepo();
  const periods = new FakePeriods();
  const auditRepo = new FakeAudit();
  const audit = new AuditService(auditRepo);
  const accounts = {
    findByIdOrThrow: async (id: string) => {
      const a = ACCOUNTS.find((x) => x.id === id);
      if (!a) throw new Error("not found");
      return a;
    },
  } as unknown as IChartOfAccountsRepository;
  const create = new CreateJournalEntryUseCase(repo as unknown as IJournalEntryRepository, accounts, periods, {} as ICostCenterRepository, audit);
  const correct = new CorrectJournalEntryUseCase(repo as unknown as IJournalEntryRepository, periods, create, audit);
  const voidUseCase = new VoidJournalEntryUseCase(repo as unknown as IJournalEntryRepository, audit, periods);
  return { repo, periods, auditRepo, correct, voidUseCase };
}

const run = <T>(fn: () => Promise<T>) =>
  tenantStorage.run({ companyId: "c1", branchId: null, userId: "contador", roles: [], permissions: new Set() }, fn);

const lines = (expense: string, amount: number) => [
  { accountId: expense, debit: amount, credit: 0 },
  { accountId: "caja", debit: 0, credit: amount },
];

describe("CorrectJournalEntryUseCase", () => {
  it("anula el original y deja uno nuevo contabilizado con la correccion y el motivo en auditoria", async () => {
    const { repo, auditRepo, correct } = setup();
    const original = repo.add({ lines: lines("papeleria", 50_000).map((l, i) => ({ id: `o${i}`, description: null, ...l })) });

    const corrected = await run(() =>
      correct.execute(original.id, { description: "Compra papeleria", lines: lines("diversos", 50_000), reason: "Cuenta equivocada" })
    );

    expect(original.status).toBe("VOID");
    expect(original.correctedByEntryId).toBe(corrected.id);
    expect(corrected.correctsEntryId).toBe(original.id);
    expect(corrected.status).toBe("POSTED");
    expect(corrected.lines[0].accountId).toBe("diversos");
    expect(auditRepo.entries.at(-1)).toMatchObject({ action: "JOURNAL_ENTRY_CORRECTED", metadata: { reason: "Cuenta equivocada" } });
  });

  it("en un asiento automatico conserva documento, fecha y sucursal y no deja cambiar el total", async () => {
    const { repo, correct } = setup();
    const original = repo.add({
      type: "PURCHASE",
      sourceType: "Purchase",
      sourceId: "p-1",
      branchId: "b-1",
      lines: lines("papeleria", 80_000).map((l, i) => ({ id: `o${i}`, description: null, ...l })),
    });

    await expect(
      run(() => correct.execute(original.id, { description: "x", lines: lines("diversos", 90_000), reason: "valor" }))
    ).rejects.toThrow(/no se puede cambiar el valor total/);

    const corrected = await run(() =>
      correct.execute(original.id, {
        date: new Date("2026-11-20T12:00:00Z"),
        description: "Compra papeleria (reclasificada)",
        lines: lines("diversos", 80_000),
        reason: "Reclasificar gasto",
      })
    );
    expect(corrected).toMatchObject({ type: "PURCHASE", sourceType: "Purchase", sourceId: "p-1", branchId: "b-1" });
    expect(corrected.date).toEqual(original.date);
  });

  it("no corrige comprobantes de un mes cerrado, ni anulados, ni sin cambios", async () => {
    const { repo, periods, correct } = setup();
    const original = repo.add({ lines: lines("papeleria", 10_000).map((l, i) => ({ id: `o${i}`, description: null, ...l })) });

    await expect(
      run(() => correct.execute(original.id, { description: "Compra papeleria", lines: lines("papeleria", 10_000), reason: "nada" }))
    ).rejects.toThrow(/No cambio nada/);

    await expect(
      run(() => correct.execute(original.id, { description: "Compra papeleria", lines: lines("grupo", 10_000), reason: "grupo" }))
    ).rejects.toThrow(/no acepta movimientos directos/);

    periods.closedMonth = 11;
    await expect(
      run(() => correct.execute(original.id, { description: "x", lines: lines("diversos", 10_000), reason: "cerrado" }))
    ).rejects.toThrow(/esta cerrado/);

    periods.closedMonth = null;
    const corrected = await run(() => correct.execute(original.id, { description: "x", lines: lines("diversos", 10_000), reason: "cuenta correcta" }));
    await expect(
      run(() => correct.execute(original.id, { description: "y", lines: lines("papeleria", 10_000), reason: "otra" }))
    ).rejects.toThrow(`ya fue corregido con el #${corrected.number}`);
  });
});

describe("VoidJournalEntryUseCase tras una correccion", () => {
  it("anular el original (ej. al cancelar la compra) anula la version corregida vigente", async () => {
    const { repo, correct, voidUseCase } = setup();
    const original = repo.add({ type: "PURCHASE", sourceType: "Purchase", sourceId: "p-1", lines: lines("papeleria", 5_000).map((l, i) => ({ id: `o${i}`, description: null, ...l })) });
    const corrected = await run(() => correct.execute(original.id, { description: "x", lines: lines("diversos", 5_000), reason: "cuenta" }));

    const voided = await run(() => voidUseCase.execute(original.id));
    expect(voided.id).toBe(corrected.id);
    expect(corrected.status).toBe("VOID");
  });

  it("desde el Libro Diario no deja anular un comprobante de un mes cerrado", async () => {
    const { repo, periods, voidUseCase } = setup();
    const entry = repo.add({ lines: lines("papeleria", 5_000).map((l, i) => ({ id: `o${i}`, description: null, ...l })) });
    periods.closedMonth = 11;
    await expect(run(() => voidUseCase.execute(entry.id, { enforceClosedPeriod: true }))).rejects.toThrow(/esta cerrado/);
    // Los flujos de otros modulos (cancelar compra/gasto) no se bloquean a medio camino.
    await run(() => voidUseCase.execute(entry.id));
    expect(entry.status).toBe("VOID");
  });
});
