import { Prisma } from "@erp/database";
import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type {
  CreateJournalEntryData,
  IJournalEntryRepository,
  JournalEntryRecord,
  PostedLineAggregate,
} from "../domain/journal-entry.repository";

type EntryRow = {
  id: string;
  number: number;
  date: Date;
  description: string;
  type: string;
  sourceType: string | null;
  sourceId: string | null;
  status: string;
  createdByUserId: string;
  postedAt: Date | null;
  costCenterId: string | null;
  branchId: string | null;
  correctsEntryId: string | null;
  correctedByEntryId: string | null;
  lines: { id: string; accountId: string; debit: unknown; credit: unknown; description: string | null }[];
};

function toRecord(row: EntryRow): JournalEntryRecord {
  return {
    id: row.id,
    number: row.number,
    date: row.date,
    description: row.description,
    type: row.type,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    status: row.status,
    createdByUserId: row.createdByUserId,
    postedAt: row.postedAt,
    costCenterId: row.costCenterId,
    branchId: row.branchId,
    correctsEntryId: row.correctsEntryId,
    correctedByEntryId: row.correctedByEntryId,
    lines: row.lines.map((l) => ({
      id: l.id,
      accountId: l.accountId,
      debit: Number(l.debit),
      credit: Number(l.credit),
      description: l.description,
    })),
  };
}

/**
 * JournalEntryLine no tiene columna companyId (ver accounting.prisma), igual que TimeEntry:
 * las consultas se filtran a mano via la relacion journalEntry.companyId.
 */
export class PrismaJournalEntryRepository implements IJournalEntryRepository {
  /**
   * Consecutivo atomico via CompanyJournalEntryCounter -- ver el comentario del modelo en
   * accounting.prisma. Mismo patron de UPDATE con increment que
   * PrismaSaleRepository.getNextSaleNumber(), con la misma semilla perezosa (P2025 -> siembra
   * desde el MAX(number) actual) para no chocar con comprobantes ya numerados antes de este
   * cambio.
   */
  private async getNextEntryNumber(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx: any,
    companyId: string
  ): Promise<number> {
    try {
      const counter = await tx.companyJournalEntryCounter.update({
        where: { companyId },
        data: { lastNumber: { increment: 1 } },
      });
      return counter.lastNumber;
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2025")) throw err;
      // Bug real encontrado y corregido aqui (confirmado en vivo con contencion real: 25 ventas
      // en paralelo la primera vez que corria contra una empresa sin fila de contador todavia):
      // un create() que choca por unique constraint ABORTA la transaccion Postgres completa, no
      // solo esa sentencia -- cualquier query posterior en el mismo tx (el update() de respaldo
      // que habia antes aqui) fallaba con "current transaction is aborted, commands ignored
      // until end of transaction block". upsert() compila a un solo INSERT ... ON CONFLICT DO
      // UPDATE atomico en Postgres -- nunca lanza P2002 por una carrera, sin necesidad de una
      // segunda sentencia de respaldo que pueda heredar una transaccion ya envenenada.
      const maxEntry = await tx.journalEntry.aggregate({ where: { companyId }, _max: { number: true } });
      const counter = await tx.companyJournalEntryCounter.upsert({
        where: { companyId },
        create: { companyId, lastNumber: (maxEntry._max.number ?? 0) + 1 },
        update: { lastNumber: { increment: 1 } },
      });
      return counter.lastNumber;
    }
  }

  private async insertEntry(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx: any,
    companyId: string,
    data: CreateJournalEntryData,
    extra: { status?: string; postedAt?: Date; correctsEntryId?: string } = {}
  ) {
    const number = await this.getNextEntryNumber(tx, companyId);
    return tx.journalEntry.create({
      data: {
        companyId,
        branchId: data.branchId,
        number,
        date: data.date,
        description: data.description,
        type: data.type,
        sourceType: data.sourceType,
        sourceId: data.sourceId,
        createdByUserId: data.createdByUserId,
        costCenterId: data.costCenterId,
        ...extra,
        lines: {
          create: data.lines.map((l) => ({
            accountId: l.accountId,
            debit: l.debit,
            credit: l.credit,
            description: l.description,
            thirdPartyType: l.thirdPartyType,
            thirdPartyId: l.thirdPartyId,
          })),
        },
      },
      include: { lines: true },
    });
  }

  async create(data: CreateJournalEntryData): Promise<JournalEntryRecord> {
    const companyId = getTenantContext().companyId;
    return prisma.$transaction(async (tx) => toRecord(await this.insertEntry(tx, companyId, data)));
  }

  async createCorrection(originalId: string, data: CreateJournalEntryData): Promise<JournalEntryRecord> {
    const companyId = getTenantContext().companyId;
    return prisma.$transaction(async (tx) => {
      // Pertenencia al tenant + carrera: solo se corrige si sigue POSTED en este instante.
      const original = await tx.journalEntry.findFirst({ where: { id: originalId, companyId, status: "POSTED" } });
      if (!original) throw new NotFoundError("JournalEntry", originalId);
      const created = await this.insertEntry(tx, companyId, data, {
        status: "POSTED",
        postedAt: new Date(),
        correctsEntryId: originalId,
      });
      const voided = await tx.journalEntry.updateMany({
        where: { id: originalId, companyId, status: "POSTED" },
        data: { status: "VOID", correctedByEntryId: created.id },
      });
      if (voided.count !== 1) throw new NotFoundError("JournalEntry", originalId);
      return toRecord(created);
    });
  }

  async list(filter?: { status?: string; type?: string }): Promise<JournalEntryRecord[]> {
    const rows = await prisma.journalEntry.findMany({
      where: { status: filter?.status, type: filter?.type },
      include: { lines: true },
      orderBy: { number: "desc" },
    });
    return rows.map(toRecord);
  }

  async findByIdOrThrow(id: string): Promise<JournalEntryRecord> {
    const row = await prisma.journalEntry.findFirst({ where: { id }, include: { lines: true } });
    if (!row) throw new NotFoundError("JournalEntry", id);
    return toRecord(row);
  }

  async updateStatus(id: string, status: string, postedAt?: Date): Promise<JournalEntryRecord> {
    await this.findByIdOrThrow(id);
    const row = await prisma.journalEntry.update({
      where: { id },
      data: { status, postedAt },
      include: { lines: true },
    });
    return toRecord(row);
  }

  async listPostedLines(filter: { from?: Date; to?: Date; accountId?: string; costCenterId?: string; branchId?: string }): Promise<PostedLineAggregate[]> {
    const companyId = getTenantContext().companyId;
    const rows = await prisma.journalEntryLine.findMany({
      where: {
        accountId: filter.accountId,
        journalEntry: {
          companyId,
          status: "POSTED",
          date: { gte: filter.from, lte: filter.to },
          costCenterId: filter.costCenterId,
          branchId: filter.branchId,
        },
      },
      include: { journalEntry: true },
      orderBy: { journalEntry: { date: "asc" } },
    });
    return rows.map((r) => ({
      id: r.id,
      accountId: r.accountId,
      debit: Number(r.debit),
      credit: Number(r.credit),
      date: r.journalEntry.date,
      entryId: r.journalEntryId,
      entryNumber: r.journalEntry.number,
      description: r.description,
      sourceType: r.journalEntry.sourceType,
      sourceId: r.journalEntry.sourceId,
      thirdPartyType: r.thirdPartyType,
      thirdPartyId: r.thirdPartyId,
    }));
  }

  async findBySource(sourceType: string, sourceId: string): Promise<JournalEntryRecord | null> {
    const companyId = getTenantContext().companyId;
    // Tras "Corregir asiento" hay dos comprobantes con el mismo origen (el original VOID y el
    // corregido): primero el vigente, si no hay, el mas reciente.
    const row =
      (await prisma.journalEntry.findFirst({
        where: { companyId, sourceType, sourceId, status: { not: "VOID" } },
        include: { lines: true },
        orderBy: { createdAt: "desc" },
      })) ??
      (await prisma.journalEntry.findFirst({
        where: { companyId, sourceType, sourceId },
        include: { lines: true },
        orderBy: { createdAt: "desc" },
      }));
    return row ? toRecord(row) : null;
  }

  async hasDraftEntriesInPeriod(year: number, month: number): Promise<boolean> {
    const companyId = getTenantContext().companyId;
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));
    const count = await prisma.journalEntry.count({
      where: { companyId, status: "DRAFT", date: { gte: start, lt: end } },
    });
    return count > 0;
  }
}
