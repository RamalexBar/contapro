-- Nota de ajuste de eliminacion de nomina electronica
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustmentNumber" TEXT;
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustmentCune" TEXT;
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustmentReferenceCode" TEXT;
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustmentReason" TEXT;
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustmentXml" TEXT;
ALTER TABLE "electronic_payrolls" ADD COLUMN "adjustedAt" TIMESTAMP(3);
