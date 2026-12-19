-- Remisiones: entrega de mercancia sin factura, que despues se factura o se anula.
CREATE TABLE "remissions" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "customerId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "observation" TEXT,
    "subtotal" DECIMAL(14,2) NOT NULL,
    "taxTotal" DECIMAL(14,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "costTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "manualInvoiceId" TEXT,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "remissions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "remission_items" (
    "id" TEXT NOT NULL,
    "remissionId" TEXT NOT NULL,
    "productId" TEXT,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,4) NOT NULL,
    "unitPrice" DECIMAL(14,4) NOT NULL,
    "taxPercent" DECIMAL(5,2) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "unitCost" DECIMAL(14,4) NOT NULL DEFAULT 0,

    CONSTRAINT "remission_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "remissions_companyId_number_key" ON "remissions"("companyId", "number");
CREATE INDEX "remissions_companyId_status_idx" ON "remissions"("companyId", "status");

ALTER TABLE "remission_items" ADD CONSTRAINT "remission_items_remissionId_fkey" FOREIGN KEY ("remissionId") REFERENCES "remissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
