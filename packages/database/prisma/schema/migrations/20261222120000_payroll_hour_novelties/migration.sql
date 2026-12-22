-- Horas extra y recargos digitados en «Liquidar nomina» (2026-12-22).
CREATE TABLE "payroll_hour_novelties" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "payrollId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "hours" DECIMAL(8,2) NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_hour_novelties_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payroll_hour_novelties_companyId_payrollId_employeeId_idx" ON "payroll_hour_novelties"("companyId", "payrollId", "employeeId");

ALTER TABLE "payroll_hour_novelties" ADD CONSTRAINT "payroll_hour_novelties_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "payrolls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
