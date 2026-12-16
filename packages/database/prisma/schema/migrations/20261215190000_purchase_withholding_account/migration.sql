-- Subcuenta del PUC en que se contabilizo cada retencion en la fuente de compras (236515/25/30/40/70).
ALTER TABLE "purchase_withholdings" ADD COLUMN "accountCode" TEXT;
