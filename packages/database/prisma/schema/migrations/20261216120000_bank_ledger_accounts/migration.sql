-- Cada banco amarrado a su subcuenta del PUC, y subcuenta predeterminada para los comprobantes automaticos.
ALTER TABLE "bank_accounts" ADD COLUMN "ledgerAccountId" TEXT;
ALTER TABLE "chart_of_accounts" ADD COLUMN "isDefaultPosting" BOOLEAN NOT NULL DEFAULT false;
