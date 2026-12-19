-- Facturas historicas importadas de Siigo como documentos (no solo comprobantes contables).
ALTER TABLE "manual_invoices" ADD COLUMN "importedFrom" TEXT;
ALTER TABLE "manual_invoices" ADD COLUMN "externalNumber" TEXT;
ALTER TABLE "manual_invoices" ADD COLUMN "dianNumber" TEXT;
ALTER TABLE "manual_invoices" ADD COLUMN "externalSellerName" TEXT;
ALTER TABLE "manual_invoices" ADD COLUMN "importedDianStatus" TEXT;

CREATE UNIQUE INDEX "manual_invoices_companyId_externalNumber_key" ON "manual_invoices"("companyId", "externalNumber");
