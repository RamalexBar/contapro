import { round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type {
  PostReceivableAdjustmentJournalEntryUseCase,
  ReceivableAdjustmentReason,
} from "../../../accounting/application/use-cases/post-receivable-adjustment-journal-entry.use-case";
import type { ICustomerRepository } from "../../../customers/domain/customer.repository";
import type { IAccountReceivableRepository, RegisterReceivablePaymentResult } from "../../domain/account-receivable.repository";

/** Metodo con el que se guarda el ajuste entre los abonos: baja el saldo sin ser un recibo de caja. */
export const ADJUSTMENT_METHOD = "ADJUSTMENT";

export interface AdjustReceivableInput {
  accountReceivableId: string;
  amount: number;
  reason: ReceivableAdjustmentReason;
  accountId?: string;
  note?: string;
}

/**
 * Ajuste de cartera (como en Siigo): rebaja el saldo de una cuenta por cobrar sin que entre plata
 * -- descuento por pronto pago, diferencia menor o castigo de una deuda incobrable -- y lo
 * contabiliza contra la cuenta de gasto del motivo.
 */
export class AdjustReceivableUseCase {
  constructor(
    private readonly accountReceivableRepo: IAccountReceivableRepository,
    private readonly customerRepo: ICustomerRepository,
    private readonly postAdjustment: PostReceivableAdjustmentJournalEntryUseCase,
    private readonly audit: AuditService
  ) {}

  async execute(input: AdjustReceivableInput): Promise<RegisterReceivablePaymentResult> {
    const amount = round2(input.amount);
    if (!(amount > 0)) throw new ValidationError("El valor del ajuste debe ser mayor a cero");
    const receivable = await this.accountReceivableRepo.findByIdOrThrow(input.accountReceivableId);
    if (amount > receivable.balance) {
      throw new ValidationError(`El ajuste (${amount}) no puede superar el saldo pendiente (${receivable.balance})`);
    }
    const result = await this.accountReceivableRepo.registerPayment(input.accountReceivableId, amount, ADJUSTMENT_METHOD, getTenantContext().userId);
    const customer = await this.customerRepo.findByIdOrThrow(result.accountReceivable.customerId);

    await this.audit.record({
      action: "RECEIVABLE_ADJUSTED",
      entityType: "AccountReceivable",
      entityId: input.accountReceivableId,
      description: `Ajuste de cartera de ${amount} a ${customer.name} (${input.reason}; saldo restante: ${result.accountReceivable.balance})`,
    });

    await this.postAdjustment.execute({
      accountReceivablePaymentId: result.payment.id,
      branchId: result.accountReceivable.branchId,
      date: result.payment.paidAt,
      customerName: customer.name,
      documentLabel: result.accountReceivable.documentLabel,
      amount,
      reason: input.reason,
      accountId: input.accountId,
      note: input.note,
    });
    return result;
  }
}
