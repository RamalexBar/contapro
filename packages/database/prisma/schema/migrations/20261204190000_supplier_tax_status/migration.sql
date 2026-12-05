-- Calidad tributaria del proveedor: regimen simple, autorretenedor, gran contribuyente.
ALTER TABLE "suppliers" ADD COLUMN "simpleTaxRegime" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "suppliers" ADD COLUMN "selfWithholder" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "suppliers" ADD COLUMN "largeTaxpayer" BOOLEAN NOT NULL DEFAULT false;
