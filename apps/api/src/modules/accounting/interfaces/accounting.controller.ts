import { PayrollParameterUvtProvider } from "../../suppliers/infrastructure/payroll-parameter-uvt-provider";
import { buildNiifFinancialPosition, buildNiifProfitOrLoss } from "../application/niif-statements";
import type { NextFunction, Request, Response } from "express";
import { endOfDayInBogota, startOfDayInBogota } from "@erp/shared-utils";
import type { AccountingReportsService } from "../application/accounting-reports.service";
import type { BankLedgerAccounts } from "../application/bank-ledger-accounts";
import type { CreateAccountUseCase } from "../application/use-cases/create-account.use-case";
import type { UpdateAccountUseCase } from "../application/use-cases/update-account.use-case";
import type { ImportChartOfAccountsUseCase } from "../application/use-cases/import-chart-of-accounts.use-case";
import type { ImportSiigoEntriesUseCase } from "../application/use-cases/import-siigo-entries.use-case";
import type { SetAccountActiveUseCase } from "../application/use-cases/set-account-active.use-case";
import type { EnableAccountDirectEntriesUseCase } from "../application/use-cases/enable-account-direct-entries.use-case";
import type { CreateJournalEntryUseCase } from "../application/use-cases/create-journal-entry.use-case";
import type { PostJournalEntryUseCase } from "../application/use-cases/post-journal-entry.use-case";
import type { VoidJournalEntryUseCase } from "../application/use-cases/void-journal-entry.use-case";
import type { CorrectJournalEntryUseCase } from "../application/use-cases/correct-journal-entry.use-case";
import type { CreateBankAccountUseCase } from "../application/use-cases/create-bank-account.use-case";
import type { ListBankAccountsUseCase } from "../application/use-cases/list-bank-accounts.use-case";
import type { RegisterBankTransactionUseCase } from "../application/use-cases/register-bank-transaction.use-case";
import type { ListBankTransactionsUseCase } from "../application/use-cases/list-bank-transactions.use-case";
import type { StartBankReconciliationUseCase } from "../application/use-cases/start-bank-reconciliation.use-case";
import type { MatchBankReconciliationItemUseCase } from "../application/use-cases/match-bank-reconciliation-item.use-case";
import type { CloseBankReconciliationUseCase } from "../application/use-cases/close-bank-reconciliation.use-case";
import type { GetBankReconciliationUseCase } from "../application/use-cases/get-bank-reconciliation.use-case";
import type { ListBankReconciliationsUseCase } from "../application/use-cases/list-bank-reconciliations.use-case";
import type { SuggestBankReconciliationMatchesUseCase } from "../application/use-cases/suggest-bank-reconciliation-matches.use-case";
import type { ExtractBankStatementUseCase } from "../application/use-cases/extract-bank-statement.use-case";
import type { CloseFinancialPeriodUseCase } from "../application/use-cases/close-financial-period.use-case";
import type { ReopenFinancialPeriodUseCase } from "../application/use-cases/reopen-financial-period.use-case";
import type { CreateWithholdingConceptUseCase } from "../application/use-cases/create-withholding-concept.use-case";
import type { UpdateWithholdingConceptUseCase } from "../application/use-cases/update-withholding-concept.use-case";
import type { DeactivateWithholdingConceptUseCase } from "../application/use-cases/deactivate-withholding-concept.use-case";
import type { ListWithholdingConceptsUseCase } from "../application/use-cases/list-withholding-concepts.use-case";
import type { CreateCostCenterUseCase } from "../application/use-cases/create-cost-center.use-case";
import type { UpdateCostCenterUseCase } from "../application/use-cases/update-cost-center.use-case";
import type { DeactivateCostCenterUseCase } from "../application/use-cases/deactivate-cost-center.use-case";
import type { ListCostCentersUseCase } from "../application/use-cases/list-cost-centers.use-case";
import type { IChartOfAccountsRepository } from "../domain/chart-of-accounts.repository";
import type { IJournalEntryRepository } from "../domain/journal-entry.repository";
import type { IFinancialPeriodRepository } from "../domain/financial-period.repository";
import type { ICompanyReader } from "../domain/company-reader.repository";
import { renderJournalEntryPdf } from "../infrastructure/pdfkit-journal-entry-renderer";
import { getTenantContext } from "../../../shared/context/request-context";
import { ValidationError } from "../../../shared/errors/app-error";
import {
  createAccountSchema,
  updateAccountSchema,
  importChartOfAccountsSchema,
  importSiigoEntriesSchema,
  createBankAccountSchema,
  linkBankLedgerAccountSchema,
  createJournalEntrySchema,
  correctJournalEntrySchema,
  matchBankReconciliationItemSchema,
  registerBankTransactionSchema,
  startBankReconciliationSchema,
  extractBankStatementSchema,
  createWithholdingConceptSchema,
  updateWithholdingConceptSchema,
  createCostCenterSchema,
  updateCostCenterSchema,
} from "./accounting.validators";

/** `?branchId=` de los informes: sin el, toda la empresa (todas las sucursales juntas). */
function queryBranchId(req: Request): string | undefined {
  return typeof req.query.branchId === "string" && req.query.branchId ? req.query.branchId : undefined;
}

const uvtProvider = new PayrollParameterUvtProvider();

export class AccountingController {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly journalRepo: IJournalEntryRepository,
    private readonly periodRepo: IFinancialPeriodRepository,
    private readonly reports: AccountingReportsService,
    private readonly createAccountUseCase: CreateAccountUseCase,
    private readonly updateAccountUseCase: UpdateAccountUseCase,
    private readonly setAccountActiveUseCase: SetAccountActiveUseCase,
    private readonly enableAccountDirectEntriesUseCase: EnableAccountDirectEntriesUseCase,
    private readonly createEntryUseCase: CreateJournalEntryUseCase,
    private readonly postEntryUseCase: PostJournalEntryUseCase,
    private readonly voidEntryUseCase: VoidJournalEntryUseCase,
    private readonly createBankAccountUseCase: CreateBankAccountUseCase,
    private readonly listBankAccountsUseCase: ListBankAccountsUseCase,
    private readonly registerBankTransactionUseCase: RegisterBankTransactionUseCase,
    private readonly listBankTransactionsUseCase: ListBankTransactionsUseCase,
    private readonly extractBankStatementUseCase: ExtractBankStatementUseCase,
    private readonly startBankReconciliationUseCase: StartBankReconciliationUseCase,
    private readonly matchBankReconciliationItemUseCase: MatchBankReconciliationItemUseCase,
    private readonly closeBankReconciliationUseCase: CloseBankReconciliationUseCase,
    private readonly getBankReconciliationUseCase: GetBankReconciliationUseCase,
    private readonly listBankReconciliationsUseCase: ListBankReconciliationsUseCase,
    private readonly suggestBankReconciliationMatchesUseCase: SuggestBankReconciliationMatchesUseCase,
    private readonly closeFinancialPeriodUseCase: CloseFinancialPeriodUseCase,
    private readonly reopenFinancialPeriodUseCase: ReopenFinancialPeriodUseCase,
    private readonly createWithholdingConceptUseCase: CreateWithholdingConceptUseCase,
    private readonly updateWithholdingConceptUseCase: UpdateWithholdingConceptUseCase,
    private readonly deactivateWithholdingConceptUseCase: DeactivateWithholdingConceptUseCase,
    private readonly listWithholdingConceptsUseCase: ListWithholdingConceptsUseCase,
    private readonly createCostCenterUseCase: CreateCostCenterUseCase,
    private readonly updateCostCenterUseCase: UpdateCostCenterUseCase,
    private readonly deactivateCostCenterUseCase: DeactivateCostCenterUseCase,
    private readonly listCostCentersUseCase: ListCostCentersUseCase,
    private readonly companyReader: ICompanyReader,
    private readonly importChartOfAccountsUseCase: ImportChartOfAccountsUseCase,
    private readonly correctEntryUseCase: CorrectJournalEntryUseCase,
    private readonly bankLedgerAccounts: BankLedgerAccounts,
    private readonly importSiigoEntriesUseCase: ImportSiigoEntriesUseCase
  ) {}

  listAccounts = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.accountRepo.list() });
    } catch (err) {
      next(err);
    }
  };

  /** Vista previa (dryRun) o carga real del plan de cuentas propio desde Excel/CSV. */
  importChartOfAccounts = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = importChartOfAccountsSchema.parse(req.body);
      res.json(await this.importChartOfAccountsUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  /** Vista previa (dryRun) o carga real de comprobantes historicos exportados de Siigo. */
  importSiigoEntries = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = importSiigoEntriesSchema.parse(req.body);
      res.json(await this.importSiigoEntriesUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  createAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createAccountSchema.parse(req.body);
      res.status(201).json(await this.createAccountUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  updateAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updateAccountSchema.parse(req.body);
      res.json(await this.updateAccountUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  activateAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.setAccountActiveUseCase.execute(req.params.id, true));
    } catch (err) {
      next(err);
    }
  };

  deactivateAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.setAccountActiveUseCase.execute(req.params.id, false));
    } catch (err) {
      next(err);
    }
  };

  enableAccountDirectEntries = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.enableAccountDirectEntriesUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  listEntries = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      res.json({ data: await this.journalRepo.list({ status }) });
    } catch (err) {
      next(err);
    }
  };

  getEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.journalRepo.findByIdOrThrow(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  createEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createJournalEntrySchema.parse(req.body);
      res.status(201).json(await this.createEntryUseCase.execute({ ...body, type: "MANUAL" }));
    } catch (err) {
      next(err);
    }
  };

  postEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.postEntryUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  voidEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.voidEntryUseCase.execute(req.params.id, { enforceClosedPeriod: true }));
    } catch (err) {
      next(err);
    }
  };

  correctEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = correctJournalEntrySchema.parse(req.body);
      res.status(201).json(await this.correctEntryUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  getEntryPdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const entry = await this.journalRepo.findByIdOrThrow(req.params.id);
      const [company, accounts] = await Promise.all([
        this.companyReader.findByIdOrThrow(getTenantContext().companyId),
        Promise.all(entry.lines.map((line) => this.accountRepo.findByIdOrThrow(line.accountId))),
      ]);
      const accountById = new Map(accounts.map((a) => [a.id, a]));
      const pdf = await renderJournalEntryPdf({
        company,
        number: entry.number,
        date: entry.date,
        description: entry.description,
        type: entry.type,
        status: entry.status,
        generatedAt: new Date(),
        lines: entry.lines.map((line) => {
          const account = accountById.get(line.accountId);
          return {
            accountCode: account?.code ?? "-",
            accountName: account?.name ?? "(cuenta no encontrada)",
            debit: line.debit,
            credit: line.credit,
            description: line.description,
          };
        }),
      });
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  getBalanceSheet = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const asOf = typeof req.query.asOf === "string" ? endOfDayInBogota(req.query.asOf) : new Date();
      const byThirdParty = req.query.byThirdParty === "true";
      res.json(await this.reports.getBalanceSheet(asOf, { byThirdParty, branchId: queryBranchId(req) }));
    } catch (err) {
      next(err);
    }
  };

  /** Balance de prueba por tercero: ?from=AAAA-MM-DD&to=AAAA-MM-DD (por defecto, el mes en curso hasta hoy). */
  getTrialBalanceByThirdParty = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });
      const fromRaw = typeof req.query.from === "string" ? req.query.from : `${today.slice(0, 8)}01`;
      const toRaw = typeof req.query.to === "string" ? req.query.to : today;
      const from = startOfDayInBogota(fromRaw);
      const to = endOfDayInBogota(toRaw);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
        throw new ValidationError("Rango de fechas invalido: from debe ser anterior o igual a to (AAAA-MM-DD)");
      }
      res.json(await this.reports.getTrialBalanceByThirdParty(from, to, queryBranchId(req)));
    } catch (err) {
      next(err);
    }
  };

  /** Estados financieros NIIF (Situacion Financiera al corte + Resultados del periodo), con los mismos saldos. */
  getNiifStatements = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const to = typeof req.query.asOf === "string" ? endOfDayInBogota(req.query.asOf) : new Date();
      const from = typeof req.query.from === "string" ? startOfDayInBogota(req.query.from) : new Date(0);
      const branchId = queryBranchId(req);
      const [balanceSheet, incomeStatement] = await Promise.all([
        this.reports.getBalanceSheet(to, { branchId }),
        this.reports.getIncomeStatement(from, to, undefined, branchId),
      ]);
      res.json({ financialPosition: buildNiifFinancialPosition(balanceSheet), profitOrLoss: buildNiifProfitOrLoss(incomeStatement) });
    } catch (err) {
      next(err);
    }
  };

  getIncomeStatement = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const from = typeof req.query.from === "string" ? startOfDayInBogota(req.query.from) : new Date(0);
      const to = typeof req.query.to === "string" ? endOfDayInBogota(req.query.to) : new Date();
      const costCenterId = typeof req.query.costCenterId === "string" ? req.query.costCenterId : undefined;
      res.json(await this.reports.getIncomeStatement(from, to, costCenterId, queryBranchId(req)));
    } catch (err) {
      next(err);
    }
  };

  getLedger = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const from = typeof req.query.from === "string" ? startOfDayInBogota(req.query.from) : undefined;
      const to = typeof req.query.to === "string" ? endOfDayInBogota(req.query.to) : undefined;
      const costCenterId = typeof req.query.costCenterId === "string" ? req.query.costCenterId : undefined;
      res.json({ data: await this.reports.getLedger(req.params.accountId, from, to, costCenterId, queryBranchId(req)) });
    } catch (err) {
      next(err);
    }
  };

  getCashFlow = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const from = typeof req.query.from === "string" ? startOfDayInBogota(req.query.from) : new Date(0);
      const to = typeof req.query.to === "string" ? endOfDayInBogota(req.query.to) : new Date();
      res.json(await this.reports.getCashFlow(from, to));
    } catch (err) {
      next(err);
    }
  };

  createBankAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createBankAccountSchema.parse(req.body);
      res.status(201).json(await this.createBankAccountUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  /** Amarra un banco ya creado a una subcuenta 1110xx existente, o le crea una nueva. */
  linkBankLedgerAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = linkBankLedgerAccountSchema.parse(req.body ?? {});
      await this.bankLedgerAccounts.link(req.params.id!, body.ledgerAccountId);
      res.json({ data: await this.listBankAccountsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  /** Banco principal: ahi caen los movimientos automaticos que no eligen banco. */
  setPrimaryBankAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.bankLedgerAccounts.setPrimary(req.params.id!);
      res.json({ data: await this.listBankAccountsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  listBankAccounts = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listBankAccountsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  registerBankTransaction = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = registerBankTransactionSchema.parse(req.body);
      res.status(201).json(await this.registerBankTransactionUseCase.execute({ ...body, bankAccountId: req.params.id }));
    } catch (err) {
      next(err);
    }
  };

  extractBankStatement = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = extractBankStatementSchema.parse(req.body);
      res.json(await this.extractBankStatementUseCase.execute({ base64: body.fileBase64, mediaType: body.mediaType }));
    } catch (err) {
      next(err);
    }
  };

  listBankTransactions = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listBankTransactionsUseCase.execute(req.params.id) });
    } catch (err) {
      next(err);
    }
  };

  startBankReconciliation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = startBankReconciliationSchema.parse(req.body);
      res.status(201).json(await this.startBankReconciliationUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  listBankReconciliations = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listBankReconciliationsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  getBankReconciliation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getBankReconciliationUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  matchBankReconciliationItem = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = matchBankReconciliationItemSchema.parse(req.body);
      res.status(201).json(await this.matchBankReconciliationItemUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  suggestBankReconciliationMatches = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.suggestBankReconciliationMatchesUseCase.execute(req.params.id) });
    } catch (err) {
      next(err);
    }
  };

  closeBankReconciliation = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.closeBankReconciliationUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  listFinancialPeriods = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const year = typeof req.query.year === "string" ? Number(req.query.year) : undefined;
      res.json({ data: await this.periodRepo.list(year) });
    } catch (err) {
      next(err);
    }
  };

  closeFinancialPeriod = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { year, month } = parsePeriodParams(req.params);
      res.json(await this.closeFinancialPeriodUseCase.execute(year, month));
    } catch (err) {
      next(err);
    }
  };

  reopenFinancialPeriod = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { year, month } = parsePeriodParams(req.params);
      res.json(await this.reopenFinancialPeriodUseCase.execute(year, month));
    } catch (err) {
      next(err);
    }
  };

  listWithholdingConcepts = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      // uvt: para que la web muestre la base minima en pesos y calcule la vista previa con la misma regla.
      res.json({ data: await this.listWithholdingConceptsUseCase.execute(), uvt: await uvtProvider.uvtForYear(new Date().getFullYear()) });
    } catch (err) {
      next(err);
    }
  };

  createWithholdingConcept = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createWithholdingConceptSchema.parse(req.body);
      res.status(201).json(await this.createWithholdingConceptUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  updateWithholdingConcept = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updateWithholdingConceptSchema.parse(req.body);
      res.json(await this.updateWithholdingConceptUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  deactivateWithholdingConcept = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.deactivateWithholdingConceptUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  listCostCenters = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listCostCentersUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  createCostCenter = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createCostCenterSchema.parse(req.body);
      res.status(201).json(await this.createCostCenterUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  updateCostCenter = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updateCostCenterSchema.parse(req.body);
      res.json(await this.updateCostCenterUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  deactivateCostCenter = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.deactivateCostCenterUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };
}

function parsePeriodParams(params: Record<string, string>): { year: number; month: number } {
  const year = Number(params.year);
  const month = Number(params.month);
  if (!Number.isInteger(year) || !Number.isInteger(month)) {
    throw new ValidationError("Año/mes invalidos");
  }
  return { year, month };
}
