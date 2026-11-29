import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatCOP } from "@erp/shared-utils";
import { AppLayout } from "../../../components/ui/AppLayout";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { Input } from "../../../components/ui/Input";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { ApiError } from "../../../lib/api-client";
import {
  createOwnCheckout,
  disableAutoRenew,
  getOwnSubscription,
  savePaymentSource,
  type PlanRecord,
} from "../api/billing.api";
import { fetchAcceptanceToken, fetchTransactionStatus, isWompiConfigured, tokenizeCard, WompiError } from "../lib/wompi";
import { getDianProviderSettings } from "../../integrations/api/integrations.api";
import { EinvoiceActivationCard } from "../components/EinvoiceActivationCard";
import { Link, useSearchParams } from "react-router-dom";
import { getCompanyProfile } from "../../company/api/company.api";

const STATUS_LABELS: Record<string, string> = {
  TRIALING: "Periodo de prueba",
  ACTIVE: "Activa",
  GRACE_PERIOD: "Periodo de gracia (pago vencido)",
  SUSPENDED: "Suspendida",
  CANCELLED: "Cancelada",
};

const STATUS_TONES: Record<string, "info" | "success" | "warning" | "danger" | "neutral"> = {
  TRIALING: "info",
  ACTIVE: "success",
  GRACE_PERIOD: "warning",
  SUSPENDED: "danger",
  CANCELLED: "neutral",
};

/** Numero de tarjeta agrupado en bloques de 4 mientras se escribe -- solo formato visual, el
 * numero real (sin espacios) sale de acá mismo en handleSubmit via .replace(/\s+/g, ""). */
function formatCardNumber(value: string): string {
  return value
    .replace(/\D/g, "")
    .slice(0, 19)
    .replace(/(\d{4})(?=\d)/g, "$1 ");
}

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 12 }, (_, i) => String(CURRENT_YEAR + i).slice(-2));

/** Formulario de tarjeta para activar cobro automatico: tokeniza directo contra la API publica de
 * Wompi desde el navegador (fetchAcceptanceToken/tokenizeCard, ver features/billing/lib/wompi.ts)
 * -- el numero/cvc de la tarjeta NUNCA se envian a nuestro backend, solo el token que devuelve
 * Wompi. Separado de "Pagar ahora" (que sigue siendo el link de checkout redirigido) porque
 * activar renovacion automatica es una accion aparte, disponible en cualquier estado de la
 * suscripcion (no solo TRIALING). */
function AutoRenewCard({ subscription, customerEmail }: { subscription: SubscriptionRecordLike; customerEmail: string | undefined }) {
  const queryClient = useQueryClient();
  const [cardNumber, setCardNumber] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [expMonth, setExpMonth] = useState<string>(MONTHS[0] ?? "01");
  const [expYear, setExpYear] = useState<string>(YEARS[0] ?? String(CURRENT_YEAR).slice(-2));
  const [cvc, setCvc] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!customerEmail) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const acceptanceToken = await fetchAcceptanceToken();
      const cardToken = await tokenizeCard({ number: cardNumber, cvc, expMonth, expYear, cardHolder });
      await savePaymentSource({ cardToken, customerEmail, acceptanceToken });
      await queryClient.invalidateQueries({ queryKey: ["own-subscription"] });
      setCardNumber("");
      setCardHolder("");
      setCvc("");
    } catch (err) {
      setFormError(err instanceof WompiError || err instanceof ApiError ? err.message : "No se pudo activar el cobro automatico");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDisable() {
    setFormError(null);
    setDisabling(true);
    try {
      await disableAutoRenew();
      await queryClient.invalidateQueries({ queryKey: ["own-subscription"] });
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "No se pudo cancelar la renovacion automatica");
    } finally {
      setDisabling(false);
    }
  }

  if (!isWompiConfigured()) return null;

  return (
    <Card title="Renovacion automatica" className="mb-6">
      {subscription.autoRenew ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <Badge tone="success">Activa</Badge>
            <span>
              {subscription.cardBrand ?? "Tarjeta"} terminada en {subscription.cardLastFour ?? "----"}
            </span>
          </div>
          <Button variant="secondary" size="sm" loading={disabling} onClick={handleDisable}>
            Cancelar renovacion automatica
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="text-sm text-slate-500">
            Guarda una tarjeta para que tu suscripcion se renueve sola cada periodo, sin tener que volver a pagar
            manualmente.
          </p>
          <Input
            label="Numero de tarjeta"
            inputMode="numeric"
            placeholder="4242 4242 4242 4242"
            value={cardNumber}
            onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
            required
          />
          <Input
            label="Nombre en la tarjeta"
            value={cardHolder}
            onChange={(e) => setCardHolder(e.target.value)}
            required
          />
          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Mes</span>
              <select
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                value={expMonth}
                onChange={(e) => setExpMonth(e.target.value)}
              >
                {MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium text-slate-700">Año</span>
              <select
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                value={expYear}
                onChange={(e) => setExpYear(e.target.value)}
              >
                {YEARS.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <Input label="CVC" inputMode="numeric" maxLength={4} value={cvc} onChange={(e) => setCvc(e.target.value.replace(/\D/g, ""))} required />
          </div>
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Button type="submit" loading={submitting} disabled={!customerEmail}>
            Activar renovacion automatica
          </Button>
        </form>
      )}
    </Card>
  );
}

type Cycle = "MONTHLY" | "YEARLY";

/** Lo mismo que la pagina de precios (LandingPage): el anual trae el certificado de firma digital. */
const CERTIFICATE_PRICE = 130000;

function annualSavingsPercent(priceMonthly: number, priceYearly: number): number {
  const fullYear = priceMonthly * 12;
  return fullYear > 0 ? Math.round(((fullYear - priceYearly) / fullYear) * 100) : 0;
}

interface SubscriptionRecordLike {
  autoRenew: boolean;
  cardLastFour: string | null;
  cardBrand: string | null;
}

export function BillingPage() {
  const user = useAuthStore((s) => s.user);
  // Wompi devuelve aqui con ?id=<transaccion>: se consulta como quedo para decirle al cliente si pago,
  // si quedo en proceso o si cancelo/le rechazaron (antes volvia sin aviso y parecia que ya tenia el plan).
  const [searchParams] = useSearchParams();
  const transactionId = searchParams.get("id");
  const { data: transactionStatus } = useQuery({
    queryKey: ["wompi-transaction", transactionId],
    queryFn: () => fetchTransactionStatus(transactionId!),
    enabled: !!transactionId,
    retry: false,
    refetchInterval: (q) => (q.state.data === "PENDING" ? 5000 : false),
  });
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["own-subscription"],
    queryFn: getOwnSubscription,
    // Pago aprobado pero el webhook aun no llega: se vuelve a consultar hasta que quede activa.
    refetchInterval: (q) => (transactionStatus === "APPROVED" && q.state.data?.subscription.status === "TRIALING" ? 4000 : false),
  });
  const [payingPlanId, setPayingPlanId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Ciclo elegido en la lista de planes; mientras no se toque, el que ya tiene la suscripcion.
  const [chosenCycle, setChosenCycle] = useState<Cycle | null>(null);
  const cycle: Cycle = chosenCycle ?? (data?.subscription.billingCycle === "YEARLY" ? "YEARLY" : "MONTHLY");

  async function pay(planId?: string) {
    if (!user?.email) return;
    setError(null);
    setPayingPlanId(planId ?? "current");
    try {
      const result = await createOwnCheckout({
        customerEmail: user.email,
        redirectUrl: `${window.location.origin}/billing`,
        planId,
        // "Pagar ahora" del plan actual no cambia el ciclo; en la lista se paga con el elegido.
        billingCycle: planId ? cycle : undefined,
      });
      window.location.href = result.checkoutUrl;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo generar el link de pago");
      setPayingPlanId(null);
    }
  }

  const isCombo = data?.plan.code.startsWith("COMBO_CAJAPRO") ?? false;
  // En prueba el plan elegido puede estar guardado (createOwnCheckout lo cambia antes de cobrar), pero
  // mientras no pague se muestra como prueba: sin "Pagar ahora" ni renovacion automatica, con la lista.
  const isTrial = data?.subscription.status === "TRIALING";
  // Mismo criterio que Panel → Empresas «Pendientes por activar facturación electrónica». El combo factura por Cajapro.
  const paidAndCurrent =
    !!data && data.plan.code !== "TRIAL" && !isCombo && (data.subscription.status === "ACTIVE" || data.subscription.status === "GRACE_PERIOD");
  const { data: dianProvider } = useQuery({
    queryKey: ["dian-provider-settings"],
    queryFn: getDianProviderSettings,
    enabled: paidAndCurrent,
    retry: false,
  });
  const needsEinvoiceActivation = paidAndCurrent && !!dianProvider && dianProvider.provider !== "FACTUS";
  // Contapro le factura cada pago a la empresa y Factus exige su municipio (codigo DANE): sin el, la factura falla.
  const { data: profile } = useQuery({ queryKey: ["company-profile"], queryFn: getCompanyProfile, enabled: !!data && !isCombo, retry: false });
  const missingMunicipality = !!profile && !profile.municipalityCode;

  return (
    <AppLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Mi suscripcion</h1>

      {isLoading && <Spinner />}

      {data && (
        <>
          {transactionId && transactionStatus && (
            <Alert
              tone={transactionStatus === "APPROVED" ? "success" : transactionStatus === "PENDING" ? "info" : "warning"}
              className="mb-6"
            >
              {transactionStatus === "APPROVED"
                ? isTrial
                  ? "Pago aprobado. Estamos activando su plan, tarda unos segundos…"
                  : "Pago aprobado. Su plan quedó activo."
                : transactionStatus === "PENDING"
                  ? "Su pago está en proceso (PSE o Nequi pueden tardar unos minutos). Esta página se actualiza sola."
                  : "El pago no se completó (se canceló o fue rechazado). No se le cobró nada: puede elegir el plan y pagar de nuevo."}
            </Alert>
          )}
          {needsEinvoiceActivation && <EinvoiceActivationCard />}
          {missingMunicipality && (
            <Alert tone="warning" className="mb-6">
              Antes de pagar, elija la ciudad o municipio de su empresa en{" "}
              <Link to="/company/profile" className="font-medium underline">
                Configuración → Datos de la empresa
              </Link>
              : lo necesitamos para enviarle la factura electrónica de su suscripción.
            </Alert>
          )}

          <Card className="mb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm text-slate-500">Plan actual</p>
                <p className="text-lg font-semibold text-slate-900">{isTrial ? "Prueba gratuita" : data.plan.name}</p>
              </div>
              <Badge tone={STATUS_TONES[data.subscription.status] ?? "neutral"}>
                {STATUS_LABELS[data.subscription.status] ?? data.subscription.status}
              </Badge>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">Ciclo</dt>
                <dd className="font-medium">{isTrial ? "—" : data.subscription.billingCycle === "YEARLY" ? "Anual" : "Mensual"}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Vence</dt>
                <dd className="font-medium">{data.subscription.currentPeriodEnd.slice(0, 10)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Precio</dt>
                <dd className="font-medium">
                  {isCombo
                    ? "Incluido en Cajapro"
                    : isTrial
                      ? formatCOP(0)
                    : formatCOP(data.subscription.billingCycle === "YEARLY" ? data.plan.priceYearly : data.plan.priceMonthly)}
                </dd>
              </div>
            </dl>

            {isCombo && (
              <Alert tone="info" className="mt-4">
                Su plan de Contapro viene en el combo de Cajapro: se paga y se renueva desde Cajapro. Cada vez que lo renueve alla, la fecha de vencimiento se corre aqui sola.
              </Alert>
            )}

            {data.plan.code !== "TRIAL" && !isCombo && !isTrial && (
              <div className="mt-4">
                <Button loading={payingPlanId === "current"} disabled={payingPlanId !== null} onClick={() => pay()}>
                  Pagar ahora
                </Button>
              </div>
            )}
            {error && (
              <Alert tone="danger" className="mt-3">
                {error}
              </Alert>
            )}
          </Card>

          {data.plan.code !== "TRIAL" && !isCombo && !isTrial && <AutoRenewCard subscription={data.subscription} customerEmail={user?.email} />}

          {/* Mientras la suscripcion siga en TRIALING se puede elegir/cambiar de plan libremente,
              sin importar cual quedo asignado de un intento anterior -- antes esto se gateaba por
              `data.plan.code === "TRIAL"`, que dejaba de ser cierto apenas alguien elegia un plan
              pago (createOwnCheckout cambia Subscription.planId ANTES de cobrar, para que el
              monto del checkout sea el correcto), asi que si esa persona no llegaba a pagar
              quedaba con un solo boton "Pagar ahora" y sin forma de volver a la lista. Tambien se
              habilita en SUSPENDED: el backend (CreateOwnSubscriptionCheckoutUseCase) ya permitia
              cambiar de plan en cualquier estado, esto solo destrababa la UI -- antes una empresa
              suspendida que queria bajar/subir de plan para reactivar quedaba forzada a pagar el
              mismo plan primero y recien despues ir a pedirle el cambio al operador de plataforma. */}
          {(data.subscription.status === "TRIALING" || data.subscription.status === "SUSPENDED") && data.availablePlans.length > 0 && (
            <Card
              title={data.subscription.status === "SUSPENDED" ? "Elegi un plan para reactivar tu suscripcion" : "Elegi un plan para empezar a pagar"}
            >
              <div className="mb-4 inline-flex rounded-lg border border-slate-200 p-1" role="group" aria-label="Forma de pago">
                {(["MONTHLY", "YEARLY"] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setChosenCycle(c)}
                    className={`rounded-md px-4 py-1.5 text-sm font-medium ${
                      cycle === c ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    {c === "MONTHLY" ? "Mensual" : "Anual"}
                  </button>
                ))}
              </div>
              {cycle === "YEARLY" ? (
                <Alert tone="success" className="mb-4">
                  Pagando el año ahorras cerca del 10% y te incluimos el <strong>certificado de firma digital</strong>{" "}
                  (normalmente {formatCOP(CERTIFICATE_PRICE)}), que se necesita para la factura electrónica.
                </Alert>
              ) : (
                <p className="mb-4 text-xs text-slate-500">
                  En el plan mensual el certificado de firma digital ({formatCOP(CERTIFICATE_PRICE)} al año) se paga aparte. En el
                  anual va incluido.
                </p>
              )}
              <div className="grid gap-4 sm:grid-cols-3">
                {data.availablePlans.map((plan: PlanRecord) => {
                  const isSelected = plan.id === data.plan.id;
                  return (
                    <div
                      key={plan.id}
                      className={`rounded-lg border p-4 ${isSelected ? "border-brand-400 bg-brand-50" : "border-slate-200"}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-slate-900">{plan.name}</p>
                        {isSelected && <Badge tone="info">Seleccionado</Badge>}
                      </div>
                      <p className="mt-1 text-xl font-bold text-brand-700">
                        {formatCOP(cycle === "YEARLY" ? plan.priceYearly : plan.priceMonthly)}
                      </p>
                      <p className="text-xs text-slate-500">{cycle === "YEARLY" ? "/año" : "/mes"}</p>
                      {cycle === "YEARLY" && (
                        <p className="mt-1 text-xs text-success-600">
                          Equivale a {formatCOP(Math.round(plan.priceYearly / 12))}/mes · ahorras{" "}
                          {annualSavingsPercent(plan.priceMonthly, plan.priceYearly)}%
                        </p>
                      )}
                      <p className="mt-2 text-xs text-slate-500">
                        Hasta {plan.maxBranches} sucursal{plan.maxBranches === 1 ? "" : "es"}, {plan.maxUsers} usuarios
                      </p>
                      <Button
                        variant="secondary"
                        className="mt-3 w-full"
                        loading={payingPlanId === plan.id}
                        disabled={payingPlanId !== null}
                        onClick={() => pay(plan.id)}
                      >
                        {cycle === "YEARLY" ? "Pagar el año" : isSelected ? "Pagar este plan" : "Cambiar a este plan"}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}

      {!isLoading && !data && (
        <Card>
          <p className="text-sm text-slate-500">
            No se encontro ninguna suscripcion para tu empresa.{" "}
            <button className="text-brand-700 hover:underline" onClick={() => refetch()}>
              Reintentar
            </button>
          </p>
        </Card>
      )}
    </AppLayout>
  );
}
