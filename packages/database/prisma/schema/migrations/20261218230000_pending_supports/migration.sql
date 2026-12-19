-- Soporte por legalizar: archivos de soportes de compra/gasto pendientes de causar.
CREATE TABLE "pending_supports" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA,
    "storageKey" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "documentType" TEXT,
    "documentId" TEXT,
    "documentLabel" TEXT,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "pending_supports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pending_supports_companyId_status_createdAt_idx" ON "pending_supports"("companyId", "status", "createdAt");
