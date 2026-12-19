-- Eventos RADIAN sobre facturas de proveedores (Registro de eventos).
ALTER TABLE "purchases" ADD COLUMN "cufe" TEXT;

CREATE TABLE "purchase_radian_events" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "eventCode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "message" TEXT,
    "claimConceptCode" TEXT,
    "personJson" TEXT NOT NULL,
    "rawResponse" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_radian_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "purchase_radian_events_companyId_purchaseId_idx" ON "purchase_radian_events"("companyId", "purchaseId");

ALTER TABLE "purchase_radian_events" ADD CONSTRAINT "purchase_radian_events_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
