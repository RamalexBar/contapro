import { RegisterTransferUseCase } from "./application/use-cases/register-transfer.use-case";
import { TransfersController } from "./interfaces/transfers.controller";
import { PostReceivableAdjustmentJournalEntryUseCase } from "./application/use-cases/post-receivable-adjustment-journal-entry.use-case";
import { OfficialBooksService } from "./application/official-books.service";
import { OfficialBooksController } from "./interfaces/official-books.controller";
import { companyProfileRepo } from "../company/company.container";
import { PostNoteJournalEntryUseCase } from "./application/use-cases/post-note-journal-entry.use-case";
import { PostManualInvoiceJournalEntryUseCase } from "./application/use-cases/post-manual-invoice-journal-entry.use-case";
import { AnnualClosingUseCase } from "./application/use-cases/annual-closing.use-case";
import { WithholdingReturnUseCase } from "./application/use-cases/withholding-return.use-case";
import { PrismaWithholdingReportReader } from "./infrastructure/prisma-withholding-report.reader";
import { ClosingController } from "./interfaces/closing.controller";
import { basePrisma } from "@erp/database";
import { getTenantContext } from "../../shared/context/request-context";
import { isCajaproComboPlan } from "../partner-api/application/use-cases/provision-partner-account.use-case";
import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { AuditService } from "../audit/application/audit.service";
// Instancia propia, no importada de cash-session.container.ts: ese container importa
// postCashSessionAdjustmentJournalEntryUseCase de aqui, importar en la otra direccion crearia un
// ciclo de modulos. PrismaCashSessionRepository no tiene estado propio, instanciarla dos veces es
// segura (mismo criterio ya usado con PrismaSupplierRepository en electronic-invoicing.container.ts).
import { PrismaCashSessionRepository } from "../cash/cash-session/infrastructure/prisma-cash-session.repository";
import { PrismaChartOfAccountsRepository } from "./infrastructure/prisma-chart-of-accounts.repository";
import { PrismaJournalEntryRepository } from "./infrastructure/prisma-journal-entry.repository";
import { PrismaFinancialPeriodRepository } from "./infrastructure/prisma-financial-period.repository";
import { PrismaBankAccountRepository } from "./infrastructure/prisma-bank-account.repository";
import { PrismaBankTransactionRepository } from "./infrastructure/prisma-bank-transaction.repository";
import { PrismaBankReconciliationRepository } from "./infrastructure/prisma-bank-reconciliation.repository";
import { PrismaWithholdingConceptRepository } from "./infrastructure/prisma-withholding-concept.repository";
import { PrismaCostCenterRepository } from "./infrastructure/prisma-cost-center.repository";
import { PrismaCompanyReaderRepository } from "./infrastructure/prisma-company-reader.repository";
import { AccountingReportsService } from "./application/accounting-reports.service";
import { GetVatSummaryUseCase } from "./application/use-cases/get-vat-summary.use-case";
import { PrismaVatActivityReader } from "./infrastructure/prisma-vat-activity.reader";
import { VatSummaryController } from "./interfaces/vat-summary.controller";
import { PrismaThirdPartyResolver } from "./infrastructure/prisma-third-party-resolver";
import { CreateAccountUseCase } from "./application/use-cases/create-account.use-case";
import { UpdateAccountUseCase } from "./application/use-cases/update-account.use-case";
import { SetAccountActiveUseCase } from "./application/use-cases/set-account-active.use-case";
import { ImportChartOfAccountsUseCase } from "./application/use-cases/import-chart-of-accounts.use-case";
import { ImportSiigoEntriesUseCase } from "./application/use-cases/import-siigo-entries.use-case";
import { PrismaSiigoThirdPartyDirectory } from "./infrastructure/prisma-siigo-third-party-directory";
import { EnableAccountDirectEntriesUseCase } from "./application/use-cases/enable-account-direct-entries.use-case";
import { CreateJournalEntryUseCase } from "./application/use-cases/create-journal-entry.use-case";
import { PostJournalEntryUseCase } from "./application/use-cases/post-journal-entry.use-case";
import { VoidJournalEntryUseCase } from "./application/use-cases/void-journal-entry.use-case";
import { CorrectJournalEntryUseCase } from "./application/use-cases/correct-journal-entry.use-case";
import { PostPayrollJournalEntryUseCase } from "./application/use-cases/post-payroll-journal-entry.use-case";
import { PostBenefitSettlementJournalEntryUseCase } from "./application/use-cases/post-benefit-settlement-journal-entry.use-case";
import { PostSaleJournalEntryUseCase } from "./application/use-cases/post-sale-journal-entry.use-case";
import { PostServiceIncomeJournalEntryUseCase } from "./application/use-cases/post-service-income-journal-entry.use-case";
import { PostReturnJournalEntryUseCase } from "./application/use-cases/post-return-journal-entry.use-case";
import { PostPurchaseJournalEntryUseCase } from "./application/use-cases/post-purchase-journal-entry.use-case";
import { PostSupplierPaymentJournalEntryUseCase } from "./application/use-cases/post-supplier-payment-journal-entry.use-case";
import { PostCashSessionAdjustmentJournalEntryUseCase } from "./application/use-cases/post-cash-session-adjustment-journal-entry.use-case";
import { PostInventoryJournalEntryUseCase } from "./application/use-cases/post-inventory-journal-entry.use-case";
import { RegularizeInventoryAccountUseCase } from "./application/use-cases/regularize-inventory-account.use-case";
import { InventoryReconciliationController } from "./interfaces/inventory-reconciliation.controller";
import { PrismaInventoryReportReader } from "../inventory/stock/infrastructure/prisma-inventory-report.reader";
import { buildValuationReport } from "../inventory/stock/application/inventory-reports";
import { PostExpenseJournalEntryUseCase } from "./application/use-cases/post-expense-journal-entry.use-case";
import { PostCommissionJournalEntryUseCase } from "./application/use-cases/post-commission-journal-entry.use-case";
import { PostDepreciationJournalEntryUseCase } from "./application/use-cases/post-depreciation-journal-entry.use-case";
import { PostReceivableCollectionJournalEntryUseCase } from "./application/use-cases/post-receivable-collection-journal-entry.use-case";
import { PostShiftCloseJournalEntryUseCase } from "./application/use-cases/post-shift-close-journal-entry.use-case";
import { CreateBankAccountUseCase } from "./application/use-cases/create-bank-account.use-case";
import { BankLedgerAccounts } from "./application/bank-ledger-accounts";
import { ListBankAccountsUseCase } from "./application/use-cases/list-bank-accounts.use-case";
import { RegisterBankTransactionUseCase } from "./application/use-cases/register-bank-transaction.use-case";
import { ListBankTransactionsUseCase } from "./application/use-cases/list-bank-transactions.use-case";
import { StartBankReconciliationUseCase } from "./application/use-cases/start-bank-reconciliation.use-case";
import { MatchBankReconciliationItemUseCase } from "./application/use-cases/match-bank-reconciliation-item.use-case";
import { CloseBankReconciliationUseCase } from "./application/use-cases/close-bank-reconciliation.use-case";
import { GetBankReconciliationUseCase } from "./application/use-cases/get-bank-reconciliation.use-case";
import { ListBankReconciliationsUseCase } from "./application/use-cases/list-bank-reconciliations.use-case";
import { SuggestBankReconciliationMatchesUseCase } from "./application/use-cases/suggest-bank-reconciliation-matches.use-case";
import { ExtractBankStatementUseCase } from "./application/use-cases/extract-bank-statement.use-case";
import { ClaudeStatementExtractionService } from "./infrastructure/claude-statement-extraction.service";
import { CloseFinancialPeriodUseCase } from "./application/use-cases/close-financial-period.use-case";
import { ReopenFinancialPeriodUseCase } from "./application/use-cases/reopen-financial-period.use-case";
import { CreateWithholdingConceptUseCase } from "./application/use-cases/create-withholding-concept.use-case";
import { UpdateWithholdingConceptUseCase } from "./application/use-cases/update-withholding-concept.use-case";
import { DeactivateWithholdingConceptUseCase } from "./application/use-cases/deactivate-withholding-concept.use-case";
import { ListWithholdingConceptsUseCase } from "./application/use-cases/list-withholding-concepts.use-case";
import { CreateCostCenterUseCase } from "./application/use-cases/create-cost-center.use-case";
import { UpdateCostCenterUseCase } from "./application/use-cases/update-cost-center.use-case";
import { DeactivateCostCenterUseCase } from "./application/use-cases/deactivate-cost-center.use-case";
import { ListCostCentersUseCase } from "./application/use-cases/list-cost-centers.use-case";
import { AccountingController } from "./interfaces/accounting.controller";

const accountRepo = new PrismaChartOfAccountsRepository();
/** Para que Compras valide la cuenta de costo o gasto elegida en una compra de servicio. */
export const chartOfAccountsRepository = accountRepo;
const journalRepo = new PrismaJournalEntryRepository();
const cashSessionRepo = new PrismaCashSessionRepository();
const bankAccountRepo = new PrismaBankAccountRepository();
const bankTransactionRepo = new PrismaBankTransactionRepository();
const bankReconciliationRepo = new PrismaBankReconciliationRepository();
const financialPeriodRepo = new PrismaFinancialPeriodRepository();
const withholdingConceptRepo = new PrismaWithholdingConceptRepository();
const costCenterRepo = new PrismaCostCenterRepository();
const companyReader = new PrismaCompanyReaderRepository();
const auditService = new AuditService(new PrismaAuditLogRepository());
const thirdPartyResolver = new PrismaThirdPartyResolver();
const statementExtractionService = new ClaudeStatementExtractionService();
const reports = new AccountingReportsService(journalRepo, accountRepo, cashSessionRepo, bankTransactionRepo, thirdPartyResolver);
/** Lo usa el dashboard (utilidad del mes = estado de resultados), sin duplicar el calculo. */
export const accountingReportsService = reports;

export const vatSummaryController = new VatSummaryController(new GetVatSummaryUseCase(journalRepo, accountRepo, new PrismaVatActivityReader()));

const createAccountUseCase = new CreateAccountUseCase(accountRepo, auditService);
/** Banco <-> subcuenta 1110xx; tambien lo usan suppliers/collections/expenses via los Post*JournalEntryUseCase. */
export const bankLedgerAccounts = new BankLedgerAccounts(bankAccountRepo, accountRepo, accountRepo, createAccountUseCase, auditService);
const updateAccountUseCase = new UpdateAccountUseCase(accountRepo, auditService);
const setAccountActiveUseCase = new SetAccountActiveUseCase(accountRepo, auditService);
const importChartOfAccountsUseCase = new ImportChartOfAccountsUseCase(
  accountRepo,
  createAccountUseCase,
  updateAccountUseCase,
  setAccountActiveUseCase
);
const enableAccountDirectEntriesUseCase = new EnableAccountDirectEntriesUseCase(accountRepo, auditService);
const createEntryUseCase = new CreateJournalEntryUseCase(journalRepo, accountRepo, financialPeriodRepo, costCenterRepo, auditService);
const postEntryUseCase = new PostJournalEntryUseCase(journalRepo, auditService);
/** Tambien lo usa manual-invoicing (importar facturas de Siigo) para encontrar/crear el cliente. */
export const siigoThirdPartyDirectory = new PrismaSiigoThirdPartyDirectory();
const importSiigoEntriesUseCase = new ImportSiigoEntriesUseCase(
  accountRepo,
  journalRepo,
  createEntryUseCase,
  siigoThirdPartyDirectory,
  auditService
);

/** Usado tambien por suppliers.container.ts (CancelPurchaseUseCase) para anular el comprobante de
 * una compra cancelada -- operacion generica, no especifica de ningun modulo. */
export const voidJournalEntryUseCase = new VoidJournalEntryUseCase(journalRepo, auditService, financialPeriodRepo);

export const accountingController = new AccountingController(
  accountRepo,
  journalRepo,
  financialPeriodRepo,
  reports,
  createAccountUseCase,
  updateAccountUseCase,
  setAccountActiveUseCase,
  enableAccountDirectEntriesUseCase,
  createEntryUseCase,
  postEntryUseCase,
  voidJournalEntryUseCase,
  new CreateBankAccountUseCase(bankAccountRepo, auditService, bankLedgerAccounts),
  new ListBankAccountsUseCase(bankAccountRepo),
  new RegisterBankTransactionUseCase(bankTransactionRepo, bankAccountRepo, auditService),
  new ListBankTransactionsUseCase(bankTransactionRepo, bankAccountRepo),
  new ExtractBankStatementUseCase(statementExtractionService),
  new StartBankReconciliationUseCase(bankReconciliationRepo, bankAccountRepo, auditService),
  new MatchBankReconciliationItemUseCase(bankReconciliationRepo, auditService),
  new CloseBankReconciliationUseCase(bankReconciliationRepo, auditService),
  new GetBankReconciliationUseCase(bankReconciliationRepo),
  new ListBankReconciliationsUseCase(bankReconciliationRepo),
  new SuggestBankReconciliationMatchesUseCase(bankReconciliationRepo, bankTransactionRepo, journalRepo),
  new CloseFinancialPeriodUseCase(financialPeriodRepo, journalRepo, auditService),
  new ReopenFinancialPeriodUseCase(financialPeriodRepo, auditService),
  new CreateWithholdingConceptUseCase(withholdingConceptRepo, auditService),
  new UpdateWithholdingConceptUseCase(withholdingConceptRepo, auditService),
  new DeactivateWithholdingConceptUseCase(withholdingConceptRepo, auditService),
  new ListWithholdingConceptsUseCase(withholdingConceptRepo),
  new CreateCostCenterUseCase(costCenterRepo, auditService),
  new UpdateCostCenterUseCase(costCenterRepo, auditService),
  new DeactivateCostCenterUseCase(costCenterRepo, auditService),
  new ListCostCentersUseCase(costCenterRepo),
  companyReader,
  importChartOfAccountsUseCase,
  new CorrectJournalEntryUseCase(journalRepo, financialPeriodRepo, createEntryUseCase, auditService),
  bankLedgerAccounts,
  importSiigoEntriesUseCase
);

/** Usado por sale.container.ts y suppliers.container.ts para resolver los conceptos de retencion
 * aplicados a una venta/compra (validar que existan, esten activos y tomar su tarifa vigente). */
export const withholdingConceptRepository = withholdingConceptRepo;

/** Usado por expenses.container.ts para validar el centro de costo opcional de un gasto (item 34
 * de docs/ALCANCE.md). */
export const costCenterRepository = costCenterRepo;

/** Usado por payroll.container.ts para generar el comprobante de nomina al aprobar un periodo. */
export const postPayrollJournalEntryUseCase = new PostPayrollJournalEntryUseCase(
  accountRepo,
  createEntryUseCase,
  postEntryUseCase
);

/** Usado por payroll.container.ts para contabilizar el pago de prestaciones (prima, cesantias, liquidacion). */
export const postBenefitSettlementJournalEntryUseCase = new PostBenefitSettlementJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por saas-admin (factura de la suscripcion de Contapro) para contabilizar el ingreso cobrado. */
export const postServiceIncomeJournalEntryUseCase = new PostServiceIncomeJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por sale.container.ts para contabilizar una venta al completarse. */
export const postSaleJournalEntryUseCase = new PostSaleJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por public-api.container.ts para contabilizar un cierre de turno de un POS externo. */
export const postShiftCloseJournalEntryUseCase = new PostShiftCloseJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por return.container.ts para contabilizar una devolucion al registrarse. */
export const postReturnJournalEntryUseCase = new PostReturnJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por suppliers.container.ts para contabilizar una compra al registrarse. */
export const postPurchaseJournalEntryUseCase = new PostPurchaseJournalEntryUseCase(
  accountRepo,
  createEntryUseCase,
  postEntryUseCase
);

/** Usado por suppliers.container.ts para contabilizar un abono a proveedor. */
export const postSupplierPaymentJournalEntryUseCase = new PostSupplierPaymentJournalEntryUseCase(
  accountRepo,
  createEntryUseCase,
  postEntryUseCase,
  bankLedgerAccounts
);

/** Usado por cash-session.container.ts para contabilizar la diferencia de un arqueo de caja. */
export const postCashSessionAdjustmentJournalEntryUseCase = new PostCashSessionAdjustmentJournalEntryUseCase(
  accountRepo,
  createEntryUseCase,
  postEntryUseCase
);

/** Usado por expenses.container.ts para contabilizar un gasto operativo al registrarse. */
export const postExpenseJournalEntryUseCase = new PostExpenseJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase, bankLedgerAccounts);

/** Usado por collections.container.ts para contabilizar un cobro sobre una cuenta por cobrar. */
export const postReceivableCollectionJournalEntryUseCase = new PostReceivableCollectionJournalEntryUseCase(
  accountRepo,
  createEntryUseCase,
  postEntryUseCase,
  bankLedgerAccounts
);

/** Usado por commissions.container.ts para contabilizar el pago de una liquidacion de comisiones. */
export const postCommissionJournalEntryUseCase = new PostCommissionJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por fixed-assets.container.ts para contabilizar una entrada de depreciacion. */
export const postDepreciationJournalEntryUseCase = new PostDepreciationJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por product.container.ts y stock.container.ts: asientos de existencias iniciales, entradas manuales y ajustes
 * de inventario (Debito/Credito 1435 contra 3115, 4295 o 5195), y por la regularizacion de la 1435. */
export const postInventoryJournalEntryUseCase = new PostInventoryJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Valor real del inventario (capas PEPS de todas las sucursales), para conciliar la 1435. */
const inventoryValueReader = {
  totalValue: async () => buildValuationReport(await new PrismaInventoryReportReader().listStockLevels({ withLayers: true })).totalValue,
};

/** Conciliacion y regularizacion de la 1435 (pantalla de Contabilidad y script src/scripts/regularize-inventory-account.ts). */
/** Combo Cajapro = la suscripcion vigente (la mas reciente, mismo criterio que billing) es un plan COMBO_CAJAPRO*. */
const cajaproComboChecker = {
  isCajaproCombo: async () => {
    const latest = await basePrisma.subscription.findFirst({
      where: { companyId: getTenantContext().companyId },
      orderBy: { createdAt: "desc" },
      select: { plan: { select: { code: true } } },
    });
    return !!latest && isCajaproComboPlan(latest.plan.code);
  },
};

export const regularizeInventoryAccountUseCase = new RegularizeInventoryAccountUseCase(
  accountRepo,
  journalRepo,
  inventoryValueReader,
  postInventoryJournalEntryUseCase,
  cajaproComboChecker
);
export const inventoryReconciliationController = new InventoryReconciliationController(regularizeInventoryAccountUseCase);

/** Cierre contable anual y formulario 350 (ver annual-closing.use-case.ts y withholding-return.use-case.ts). */
export const closingController = new ClosingController(
  new AnnualClosingUseCase(accountRepo, journalRepo, financialPeriodRepo, createEntryUseCase, postEntryUseCase, auditService),
  new WithholdingReturnUseCase(new PrismaWithholdingReportReader(), accountRepo, journalRepo, createEntryUseCase, postEntryUseCase, auditService)
);

/** Usado por manual-invoicing.container.ts: comprobante de cada factura manual. */
export const postManualInvoiceJournalEntryUseCase = new PostManualInvoiceJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Usado por credit-note y debit-note: comprobante de las notas libres. */
export const postNoteJournalEntryUseCase = new PostNoteJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);

/** Libros oficiales (Mayor y Balances, Diario, Inventarios y Balances, Cambios en el patrimonio). */
export const officialBooksController = new OfficialBooksController(new OfficialBooksService(journalRepo, accountRepo, companyProfileRepo));

/** Traslados de fondos entre caja y bancos (Cajas y bancos -> Traslados). */
export const transfersController = new TransfersController(
  new RegisterTransferUseCase(accountRepo, bankAccountRepo, bankLedgerAccounts, bankTransactionRepo, journalRepo, createEntryUseCase, postEntryUseCase, auditService)
);

/** Ajuste de cartera (lo usa collections.container.ts). */
export const postReceivableAdjustmentJournalEntryUseCase = new PostReceivableAdjustmentJournalEntryUseCase(accountRepo, createEntryUseCase, postEntryUseCase);
