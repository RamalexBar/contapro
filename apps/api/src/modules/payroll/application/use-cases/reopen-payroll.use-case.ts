import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IPayrollDeductionRepository } from "../../domain/payroll-deduction.repository";
import type { IPayrollRepository, PayrollRecord } from "../../domain/payroll.repository";

const DEDUCTION_CONCEPT_CODES = new Set(["LOAN_DEDUCTION", "GARNISHMENT"]);

/** Lo que necesita para deshacer la aprobacion sin tocar otros modulos por dentro. */
export interface IPayrollReopenPorts {
  /** Hay nomina electronica de ese mes ya generada/enviada a la DIAN (no se puede deshacer, va por nota de ajuste). */
  hasElectronicPayrollForMonth(year: number, month: number): Promise<boolean>;
  /** Anula el comprobante contable de la nomina (sourceType Payroll), si existe y no esta anulado. */
  voidPayrollJournalEntry(payrollId: string): Promise<void>;
  /** Devuelve a "por pagar" las comisiones que esta nomina habia marcado pagadas. */
  unmarkCommissions(payrollId: string): Promise<void>;
}

/**
 * "Editar nomina" despues de aprobada (equivalente al "Editar nomina" de Siigo): deshace todo lo
 * que hizo ApprovePayrollUseCase y la deja en CALCULATED para corregir novedades y recalcular.
 * Solo si NO se ha pagado y NO hay nomina electronica de ese mes en la DIAN -- en esos casos la
 * correccion legal es otra (nota de ajuste), y se dice con un mensaje claro.
 */
export class ReopenPayrollUseCase {
  constructor(
    private readonly repo: IPayrollRepository,
    private readonly deductionRepo: IPayrollDeductionRepository,
    private readonly ports: IPayrollReopenPorts,
    private readonly audit: AuditService
  ) {}

  async execute(id: string): Promise<PayrollRecord> {
    const payroll = await this.repo.findByIdOrThrow(id);
    if (payroll.status === "PAID") {
      throw new ValidationError("Esta nomina ya se pago: no se puede reabrir. Si hubo un error, corrijalo en el periodo siguiente.");
    }
    if (payroll.status !== "APPROVED") {
      throw new ValidationError(`Solo se puede reabrir una nomina aprobada (actual: ${payroll.status}). Si no esta aprobada, solo vuelva a Calcular.`);
    }
    if (await this.ports.hasElectronicPayrollForMonth(payroll.year, payroll.month)) {
      throw new ValidationError(
        "La nomina electronica de este mes ya se genero para la DIAN: no se puede reabrir. La correccion se hace con una nota de ajuste."
      );
    }

    const withDetails = await this.repo.findWithDetailsOrThrow(id);
    // Devuelve a cada libranza/embargo lo que se le habia descontado al aprobar (applyPeriodAmount con
    // monto negativo suma al saldo y la deja ACTIVE de nuevo).
    for (const detail of withDetails.details) {
      for (const item of detail.items) {
        if (item.payrollDeductionId && DEDUCTION_CONCEPT_CODES.has(item.conceptCode)) {
          await this.deductionRepo.applyPeriodAmount(item.payrollDeductionId, -item.amount);
        }
      }
    }
    await this.ports.voidPayrollJournalEntry(id);
    await this.ports.unmarkCommissions(id);
    const updated = await this.repo.updateStatus(id, "CALCULATED");

    await this.audit.record({
      action: "PAYROLL_REOPENED",
      entityType: "Payroll",
      entityId: id,
      description: `Nomina reabierta para corregir: ${updated.month}/${updated.year} (se anulo su comprobante contable)`,
    });
    return updated;
  }
}
