import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { requirePermission } from "../../../shared/middlewares/require-permission.middleware";
import { accountingController, closingController, inventoryReconciliationController, vatSummaryController, officialBooksController, transfersController } from "../accounting.container";

export const accountingRouter = Router();
accountingRouter.use(tenantContextMiddleware);

accountingRouter.get(
  "/chart-of-accounts",
  requirePermission("accounting.read"),
  accountingController.listAccounts
);
accountingRouter.post(
  "/chart-of-accounts",
  requirePermission("accounting.manage"),
  accountingController.createAccount
);
accountingRouter.post(
  "/chart-of-accounts/import",
  requirePermission("accounting.manage"),
  accountingController.importChartOfAccounts
);
accountingRouter.post(
  "/journal-entries/import-siigo",
  requirePermission("accounting.manage"),
  accountingController.importSiigoEntries
);
accountingRouter.patch(
  "/chart-of-accounts/:id",
  requirePermission("accounting.manage"),
  accountingController.updateAccount
);
accountingRouter.post(
  "/chart-of-accounts/:id/activate",
  requirePermission("accounting.manage"),
  accountingController.activateAccount
);
accountingRouter.post(
  "/chart-of-accounts/:id/deactivate",
  requirePermission("accounting.manage"),
  accountingController.deactivateAccount
);
accountingRouter.post(
  "/chart-of-accounts/:id/enable-entries",
  requirePermission("accounting.manage"),
  accountingController.enableAccountDirectEntries
);

accountingRouter.get("/journal-entries", requirePermission("accounting.read"), accountingController.listEntries);
accountingRouter.get("/journal-entries/:id", requirePermission("accounting.read"), accountingController.getEntry);
accountingRouter.get("/journal-entries/:id/pdf", requirePermission("accounting.read"), accountingController.getEntryPdf);
accountingRouter.post(
  "/journal-entries",
  requirePermission("accounting.manage"),
  accountingController.createEntry
);
accountingRouter.post(
  "/journal-entries/:id/post",
  requirePermission("accounting.manage"),
  accountingController.postEntry
);
accountingRouter.post(
  "/journal-entries/:id/void",
  requirePermission("accounting.manage"),
  accountingController.voidEntry
);
accountingRouter.post(
  "/journal-entries/:id/correct",
  requirePermission("accounting.manage"),
  accountingController.correctEntry
);

accountingRouter.get(
  "/reports/balance-sheet",
  requirePermission("accounting.read"),
  accountingController.getBalanceSheet
);
accountingRouter.get(
  "/reports/income-statement",
  requirePermission("accounting.read"),
  accountingController.getIncomeStatement
);
accountingRouter.get(
  "/reports/ledger/:accountId",
  requirePermission("accounting.read"),
  accountingController.getLedger
);
accountingRouter.get(
  "/reports/cash-flow",
  requirePermission("accounting.read"),
  accountingController.getCashFlow
);
// Resumen de IVA para el formulario 300 (2026-10-24)
accountingRouter.get("/reports/vat-summary", requirePermission("accounting.read"), vatSummaryController.get);
accountingRouter.get("/reports/niif", requirePermission("accounting.read"), accountingController.getNiifStatements);
accountingRouter.get("/reports/official-books", requirePermission("accounting.read"), officialBooksController.get);
accountingRouter.get(
  "/reports/trial-balance-by-third-party",
  requirePermission("accounting.read"),
  accountingController.getTrialBalanceByThirdParty
);

accountingRouter.get("/transfers", requirePermission("accounting.read"), transfersController.list);
accountingRouter.post("/transfers", requirePermission("accounting.manage"), transfersController.create);
accountingRouter.post("/bank-accounts", requirePermission("accounting.manage"), accountingController.createBankAccount);
accountingRouter.get("/bank-accounts", requirePermission("accounting.read"), accountingController.listBankAccounts);
accountingRouter.post("/bank-accounts/:id/ledger-account", requirePermission("accounting.manage"), accountingController.linkBankLedgerAccount);
accountingRouter.post("/bank-accounts/:id/primary", requirePermission("accounting.manage"), accountingController.setPrimaryBankAccount);
accountingRouter.post(
  "/bank-accounts/:id/transactions",
  requirePermission("accounting.manage"),
  accountingController.registerBankTransaction
);
accountingRouter.get(
  "/bank-accounts/:id/transactions",
  requirePermission("accounting.read"),
  accountingController.listBankTransactions
);
accountingRouter.post(
  "/bank-accounts/extract-statement",
  requirePermission("accounting.manage"),
  accountingController.extractBankStatement
);

accountingRouter.post(
  "/bank-reconciliations",
  requirePermission("accounting.manage"),
  accountingController.startBankReconciliation
);
accountingRouter.get(
  "/bank-reconciliations",
  requirePermission("accounting.read"),
  accountingController.listBankReconciliations
);
accountingRouter.get(
  "/bank-reconciliations/:id",
  requirePermission("accounting.read"),
  accountingController.getBankReconciliation
);
accountingRouter.get(
  "/bank-reconciliations/:id/suggested-matches",
  requirePermission("accounting.read"),
  accountingController.suggestBankReconciliationMatches
);
accountingRouter.post(
  "/bank-reconciliations/:id/match",
  requirePermission("accounting.manage"),
  accountingController.matchBankReconciliationItem
);
accountingRouter.post(
  "/bank-reconciliations/:id/close",
  requirePermission("accounting.manage"),
  accountingController.closeBankReconciliation
);

accountingRouter.get(
  "/financial-periods",
  requirePermission("accounting.read"),
  accountingController.listFinancialPeriods
);
accountingRouter.post(
  "/financial-periods/:year/:month/close",
  requirePermission("accounting.manage"),
  accountingController.closeFinancialPeriod
);
accountingRouter.post(
  "/financial-periods/:year/:month/reopen",
  requirePermission("accounting.manage"),
  accountingController.reopenFinancialPeriod
);

accountingRouter.get(
  "/withholding-concepts",
  requirePermission("accounting.read"),
  accountingController.listWithholdingConcepts
);
accountingRouter.post(
  "/withholding-concepts",
  requirePermission("accounting.manage"),
  accountingController.createWithholdingConcept
);
accountingRouter.patch(
  "/withholding-concepts/:id",
  requirePermission("accounting.manage"),
  accountingController.updateWithholdingConcept
);
accountingRouter.post(
  "/withholding-concepts/:id/deactivate",
  requirePermission("accounting.manage"),
  accountingController.deactivateWithholdingConcept
);

accountingRouter.get("/cost-centers", requirePermission("accounting.read"), accountingController.listCostCenters);
accountingRouter.post("/cost-centers", requirePermission("accounting.manage"), accountingController.createCostCenter);
accountingRouter.patch(
  "/cost-centers/:id",
  requirePermission("accounting.manage"),
  accountingController.updateCostCenter
);
accountingRouter.post(
  "/cost-centers/:id/deactivate",
  requirePermission("accounting.manage"),
  accountingController.deactivateCostCenter
);

// Conciliacion de la cuenta 1435 contra el inventario valorizado real (2026-11-10).
accountingRouter.get("/inventory-reconciliation", requirePermission("accounting.read"), inventoryReconciliationController.get);
accountingRouter.post(
  "/inventory-reconciliation/regularize",
  requirePermission("accounting.manage"),
  inventoryReconciliationController.regularize
);

// Cierre contable anual (traslado de resultados a 3605/3610) y formulario 350.
accountingRouter.get("/accounting/annual-closing", requirePermission("accounting.read"), closingController.previewAnnualClosing);
accountingRouter.post("/accounting/annual-closing", requirePermission("accounting.manage"), closingController.postAnnualClosing);
accountingRouter.get("/reports/withholding-return", requirePermission("accounting.read"), closingController.getWithholdingReturn);
accountingRouter.post("/reports/withholding-return/payment", requirePermission("accounting.manage"), closingController.payWithholdingReturn);
