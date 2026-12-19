import { getTenantContext } from "../../../shared/context/request-context";
import type { IChartOfAccountsRepository } from "../domain/chart-of-accounts.repository";
import type { IJournalEntryRepository } from "../domain/journal-entry.repository";
import { ANNUAL_CLOSING_SOURCE } from "./use-cases/annual-closing.use-case";
import {
  buildEquityChangesBook,
  buildGeneralLedgerBook,
  buildInventoryAndBalancesBook,
  buildJournalBook,
  type BookLevel,
} from "./official-books";

export type OfficialBook = "mayor" | "diario" | "inventarios" | "patrimonio";

/** Datos de la empresa para el encabezado de cada libro (razon social y NIT). */
export interface IBookCompanyReader {
  findByIdOrThrow(id: string): Promise<{ legalName: string; name: string; nit: string; dv: string | null }>;
}

/** Libros oficiales (Contabilidad -> Reportes -> Libros oficiales). */
export class OfficialBooksService {
  constructor(
    private readonly journalRepo: Pick<IJournalEntryRepository, "listPostedLines">,
    private readonly accountRepo: Pick<IChartOfAccountsRepository, "list">,
    private readonly companyReader: IBookCompanyReader
  ) {}

  async get(input: { book: OfficialBook; from: Date; to: Date; level: BookLevel; branchId?: string }) {
    const [company, accounts, lines] = await Promise.all([
      this.companyReader.findByIdOrThrow(getTenantContext().companyId),
      this.accountRepo.list(),
      // Todo el historico hasta la fecha final: los saldos iniciales salen de lo anterior al periodo.
      this.journalRepo.listPostedLines({ to: input.to, branchId: input.branchId }),
    ]);
    const header = {
      company: company.legalName || company.name,
      nit: company.dv && !company.nit.includes("-") ? `${company.nit}-${company.dv}` : company.nit,
      from: input.from.toISOString(),
      to: input.to.toISOString(),
      level: input.level,
    };
    const params = { from: input.from, to: input.to, level: input.level, accounts, lines };
    switch (input.book) {
      case "mayor":
        return { book: input.book, ...header, ...buildGeneralLedgerBook(params) };
      case "diario":
        return { book: input.book, ...header, ...buildJournalBook(params) };
      case "inventarios":
        return { book: input.book, ...header, ...buildInventoryAndBalancesBook({ asOf: input.to, level: input.level, accounts, lines }) };
      case "patrimonio":
        return { book: input.book, ...header, ...buildEquityChangesBook({ ...params, closingSourceType: ANNUAL_CLOSING_SOURCE }) };
    }
  }
}
