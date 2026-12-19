-- Compras y pagos historicos traidos de Siigo (desde los comprobantes ya importados).
ALTER TABLE "purchases" ADD COLUMN "importedFrom" TEXT;
ALTER TABLE "purchases" ADD COLUMN "externalNumber" TEXT;
CREATE UNIQUE INDEX "purchases_companyId_externalNumber_key" ON "purchases"("companyId", "externalNumber");

ALTER TABLE "accounts_payable" ADD COLUMN "payableAccountId" TEXT;

ALTER TABLE "supplier_payments" ADD COLUMN "externalNumber" TEXT;
ALTER TABLE "supplier_payments" ADD COLUMN "journalEntryId" TEXT;
