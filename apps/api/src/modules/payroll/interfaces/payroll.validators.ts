export { createPayrollDeductionSchema, createPayrollParameterSchema, createPayrollSchema } from "@erp/shared-types";

import { z } from "zod";

export const updatePayrollSettingsSchema = z.object({ exemptArt1141: z.boolean() });

const terminationReasons = ["RESIGNATION", "JUST_CAUSE", "WITHOUT_JUST_CAUSE", "END_OF_TERM", "MUTUAL_AGREEMENT"] as const;

export const settleBenefitsSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SERVICE_BONUS"), year: z.number().int().min(2000).max(2100), semester: z.union([z.literal(1), z.literal(2)]) }),
  z.object({ type: z.literal("SEVERANCE"), year: z.number().int().min(2000).max(2100) }),
  z.object({
    type: z.literal("TERMINATION"),
    employeeId: z.string().uuid(),
    reason: z.enum(terminationReasons),
    fixedTermEndDate: z.coerce.date().optional(),
  }),
]);

const money = z.number().min(0).optional();

/** "Nomina ya pagada" (POST /payrolls/paid-entry): ver application/paid-payroll-entry.ts. */
export const registerPaidPayrollSchema = z.object({
  year: z.number().int().min(2021).max(2100),
  month: z.number().int().min(1).max(12),
  branchId: z.string().uuid().optional(),
  postAccounting: z.boolean().default(false),
  rows: z
    .array(
      z.object({
        employeeId: z.string().uuid(),
        daysWorked: z.number().min(0).max(30),
        salary: z.number().min(0),
        transportAllowance: money,
        overtimeDayHours: money,
        overtimeDay: money,
        overtimeNightHours: money,
        overtimeNight: money,
        nightSurchargeHours: money,
        nightSurcharge: money,
        sundayHours: money,
        sundaySurcharge: money,
        commission: money,
        nonSalaryBonus: money,
        vacationDays: money,
        vacationPay: money,
        sickLeaveDays: money,
        sickLeave: money,
        serviceBonusDays: money,
        serviceBonus: money,
        severance: money,
        severanceInterest: money,
        health: z.number().min(0),
        pension: z.number().min(0),
        solidarityFund: money,
        withholdingTax: money,
        loanDeduction: money,
        otherDeductions: money,
        netPaid: money,
      })
    )
    .min(1)
    .max(500),
});
