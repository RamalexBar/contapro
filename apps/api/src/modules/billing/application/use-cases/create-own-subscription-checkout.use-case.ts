import { getTenantContext } from "../../../../shared/context/request-context";
import { isCajaproComboPlan } from "../../../partner-api/application/use-cases/provision-partner-account.use-case";
import { NotFoundError, ValidationError } from "../../../../shared/errors/app-error";
import type { CreateSubscriptionCheckoutUseCase } from "../../../saas-admin/application/use-cases/create-subscription-checkout.use-case";
import type { IPlanRepository } from "../../../saas-admin/domain/plan.repository";
import type { ISubscriptionRepository } from "../../../saas-admin/domain/subscription.repository";

export interface CreateOwnSubscriptionCheckoutInput {
  customerEmail: string;
  redirectUrl?: string;
  /** Si viene y es distinto al plan actual, cambia la suscripcion a ese plan ANTES de generar el
   * checkout (sin cobrar nada por el cambio en si) -- asi una empresa en TRIAL puede elegir su
   * primer plan pago desde la misma pantalla, en vez de necesitar que el operador de la
   * plataforma se lo asigne a mano. */
  planId?: string;
  /** Mensual o anual. Si viene y es distinto al ciclo actual, se cambia antes de generar el
   * checkout -- el monto sale del plan segun el ciclo (CreateSubscriptionCheckoutUseCase) y al
   * confirmarse el pago se suman 12 meses en vez de 1 (ConfirmWompiPaymentUseCase). Asi la
   * empresa puede pagar el anual desde "Mi suscripcion" sin pedirselo al operador. */
  billingCycle?: "MONTHLY" | "YEARLY";
}

/**
 * Resuelve cual es la suscripcion de la PROPIA empresa (nunca un id externo) y reusa
 * CreateSubscriptionCheckoutUseCase (el mismo que usa el panel de plataforma) para no duplicar la
 * logica de calculo de monto/generacion de firma -- esto es lo unico nuevo: encontrar el
 * subscriptionId correcto sin que el llamador lo mande, y el cambio de plan opcional previo.
 */
export class CreateOwnSubscriptionCheckoutUseCase {
  constructor(
    private readonly subscriptionRepo: ISubscriptionRepository,
    private readonly planRepo: IPlanRepository,
    private readonly createCheckout: CreateSubscriptionCheckoutUseCase
  ) {}

  async execute(input: CreateOwnSubscriptionCheckoutInput) {
    const companyId = getTenantContext().companyId;
    const subscription = await this.subscriptionRepo.findLatestByCompanyId(companyId);
    if (!subscription) throw new NotFoundError("Subscription");

    // El combo lo cobra Cajapro: un link de pago de Contapro le cobraria dos veces lo mismo. Solo si
    // ya quedo suspendida (Cajapro dejo de pagarlo) puede elegir y pagar un plan propio de Contapro.
    const currentPlan = await this.planRepo.findByIdOrThrow(subscription.planId);
    if (isCajaproComboPlan(currentPlan.code) && subscription.status !== "SUSPENDED") {
      throw new ValidationError("Su plan de Contapro viene en el combo de Cajapro: se paga desde Cajapro");
    }

    const planChanges = !!input.planId && input.planId !== subscription.planId;
    const cycleChanges = !!input.billingCycle && input.billingCycle !== subscription.billingCycle;
    if (planChanges) {
      const newPlan = await this.planRepo.findByIdOrThrow(input.planId!);
      if (newPlan.code === "TRIAL") {
        throw new ValidationError("No podes cambiar a un plan de prueba, elegi un plan pago");
      }
    }
    if (planChanges || cycleChanges) {
      await this.subscriptionRepo.updatePlan(
        subscription.id,
        planChanges ? input.planId! : subscription.planId,
        cycleChanges ? input.billingCycle : undefined
      );
    }

    return this.createCheckout.execute({
      subscriptionId: subscription.id,
      customerEmail: input.customerEmail,
      redirectUrl: input.redirectUrl,
    });
  }
}
