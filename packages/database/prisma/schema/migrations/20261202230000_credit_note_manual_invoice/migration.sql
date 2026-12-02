-- Nota credito de anulacion sobre una factura de «Factura electronica» (modules/manual-invoicing).
ALTER TABLE "credit_notes" ADD COLUMN "manualInvoiceId" TEXT;

CREATE INDEX "credit_notes_manualInvoiceId_idx" ON "credit_notes"("manualInvoiceId");
