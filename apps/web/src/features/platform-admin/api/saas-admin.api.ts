import type { CreatePayrollParameterInput } from "@erp/shared-types";
import type { PayrollParameterRecord } from "../../payroll/api/payroll.api";
import { platformApiFetch } from "../lib/platform-api-client";
import type { PlatformAdminUser } from "../hooks/usePlatformAuthStore";

export interface LoginPlatformAdminResult {
  accessToken: string;
  platformAdmin: PlatformAdminUser;
}

export function loginPlatformAdmin(input: { email: string; password: string }): Promise<LoginPlatformAdminResult> {
  return platformApiFetch("/admin/auth/login", { method: "POST", body: input });
}

export interface PlanRecord {
  id: string;
  code: string;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  maxBranches: number;
  maxUsers: number;
  features: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
}

export interface CreatePlanInput {
  code: string;
  name: string;
  priceMonthly: number;
  priceYearly: number;
  maxBranches: number;
  maxUsers: number;
}

export function listPlans(): Promise<{ data: PlanRecord[] }> {
  return platformApiFetch("/admin/plans");
}

export function createPlan(input: CreatePlanInput): Promise<PlanRecord> {
  return platformApiFetch("/admin/plans", { method: "POST", body: { ...input, features: {} } });
}

export type SubscriptionStatus = "TRIALING" | "ACTIVE" | "GRACE_PERIOD" | "SUSPENDED" | "CANCELLED";

export interface SubscriptionPaymentRecord {
  id: string;
  amount: number;
  method: string;
  reference: string | null;
  status: string;
  paidAt: string | null;
  createdAt: string;
  /** Factura que Contapro le emitio al cliente por este pago; invoiceError = ultimo intento fallido. */
  invoicedAt: string | null;
  invoiceError: string | null;
}

export interface SubscriptionRecord {
  id: string;
  companyId: string;
  planId: string;
  status: SubscriptionStatus;
  billingCycle: string;
  startDate: string;
  currentPeriodEnd: string;
  graceEndsAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  companyName: string;
  planName: string;
  planCode: string;
  // Ultimo pago CONFIRMED (el mas reciente), null si todavia no ha pagado ninguno (ej. TRIAL).
  lastPayment: SubscriptionPaymentRecord | null;
}

export interface CreateSubscriptionInput {
  companyId: string;
  planId: string;
  status: SubscriptionStatus;
  billingCycle: "MONTHLY" | "YEARLY";
  startDate: string;
  currentPeriodEnd: string;
}

export function listSubscriptions(): Promise<{ data: SubscriptionRecord[] }> {
  return platformApiFetch("/admin/subscriptions");
}

export function createSubscription(input: CreateSubscriptionInput): Promise<SubscriptionRecord> {
  return platformApiFetch("/admin/subscriptions", { method: "POST", body: input });
}

export function registerSubscriptionPayment(
  id: string,
  input: { amount: number; method: string; reference?: string }
): Promise<{ subscription: SubscriptionRecord; payment: unknown; invoice: SubscriptionInvoiceOutcome | null }> {
  return platformApiFetch(`/admin/subscriptions/${id}/payments`, { method: "POST", body: input });
}

/** Que paso con la factura que Contapro le emite al cliente por un pago. */
export interface SubscriptionInvoiceOutcome {
  status: "INVOICED" | "NOT_CONFIGURED" | "SKIPPED" | "FAILED";
  electronicStatus?: string | null;
  electronicNumber?: string | null;
  reason?: string;
  error?: string;
}

export function describeSubscriptionInvoice(outcome: SubscriptionInvoiceOutcome): string {
  switch (outcome.status) {
    case "INVOICED":
      return outcome.electronicStatus === "ACCEPTED"
        ? `emitida y aceptada por la DIAN (${outcome.electronicNumber}); le llega al correo del cliente.`
        : `creada, pero la factura electrónica quedó en estado ${outcome.electronicStatus ?? "sin generar"}.`;
    case "NOT_CONFIGURED":
      return "no se emitió: todavía no está configurada la empresa de Contapro que factura.";
    case "SKIPPED":
      return `no aplica (${outcome.reason}).`;
    case "FAILED":
      return `falló: ${outcome.error}`;
  }
}

/** Reintenta la factura al cliente de un pago ya confirmado. */
export function retrySubscriptionPaymentInvoice(paymentId: string): Promise<{ status: string; message: string }> {
  return platformApiFetch(`/admin/subscription-payments/${paymentId}/invoice`, { method: "POST" });
}

export interface CompanyWithSubscriptionRecord {
  companyId: string;
  companyName: string;
  nit: string;
  isActive: boolean;
  subscriptionStatus: SubscriptionStatus | null;
  planName: string | null;
  currentPeriodEnd: string | null;
  graceEndsAt: string | null;
  registeredAt: string;
  planCode: string | null;
  electronicInvoicingProvider: string;
  factusActivationRequestedAt: string | null;
}

/** Mensajes del formulario de contacto de contapro.com.co. */
export interface ContactMessage {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string;
  source: string;
  createdAt: string;
  handledAt: string | null;
}

export function listContactMessages(): Promise<{ data: ContactMessage[] }> {
  return platformApiFetch("/admin/contact-messages");
}

export function setContactMessageHandled(id: string, handled: boolean): Promise<void> {
  return platformApiFetch(`/admin/contact-messages/${id}/handled`, { method: "PATCH", body: { handled } });
}

export function listCompanies(): Promise<{ data: CompanyWithSubscriptionRecord[] }> {
  return platformApiFetch("/admin/companies");
}

/** Archivar (nadie entra, no se cobra; no se borra nada) o reactivar una empresa. */
export function setCompanyArchived(companyId: string, archived: boolean): Promise<void> {
  return platformApiFetch(`/admin/companies/${companyId}/archived`, { method: "PATCH", body: { archived } });
}

/** Borrar definitivamente una empresa archivada (hay que escribir su nombre exacto). */
export function deleteCompany(companyId: string, confirmName: string): Promise<{ deleted: number }> {
  return platformApiFetch(`/admin/companies/${companyId}`, { method: "DELETE", body: { confirmName } });
}

export interface SaasDashboardStats {
  companiesByStatus: Record<SubscriptionStatus, number>;
  upcomingRenewals: number;
  monthlyRevenueConfirmed: number;
}

export function getSaasDashboard(): Promise<SaasDashboardStats> {
  return platformApiFetch("/admin/dashboard");
}

export type FactusActivationMediaType = "application/pdf" | "image/jpeg" | "image/png";

export interface FactusActivationAttachmentInput {
  filename: string;
  mediaType: FactusActivationMediaType;
  base64: string;
}

export interface SendFactusActivationRequestInput {
  integrationVersion: "v1" | "v2";
  rut: FactusActivationAttachmentInput;
  legalRepCertificate: FactusActivationAttachmentInput | null;
  legalRepId: FactusActivationAttachmentInput;
  purchaseProof: FactusActivationAttachmentInput;
  logo: FactusActivationAttachmentInput;
}

export function sendFactusActivationRequest(companyId: string, input: SendFactusActivationRequestInput): Promise<void> {
  return platformApiFetch(`/admin/companies/${companyId}/factus-activation-request`, { method: "POST", body: input });
}

export interface PlatformAdminRecord {
  id: string;
  email: string;
  fullName: string;
  isActive: boolean;
  createdAt: string;
}

export function listPlatformAdmins(): Promise<{ data: PlatformAdminRecord[] }> {
  return platformApiFetch("/admin/platform-admins");
}

export function createPlatformAdmin(input: { email: string; password: string; fullName: string }): Promise<PlatformAdminRecord> {
  return platformApiFetch("/admin/platform-admins", { method: "POST", body: input });
}

export function setPlatformAdminActive(id: string, isActive: boolean): Promise<PlatformAdminRecord> {
  return platformApiFetch(`/admin/platform-admins/${id}`, { method: "PATCH", body: { isActive } });
}

export function setPlatformAdminPassword(id: string, password: string): Promise<void> {
  return platformApiFetch(`/admin/platform-admins/${id}/password`, { method: "PUT", body: { password } });
}

// ---- Parametros legales de nomina (tabla global; solo este panel los publica) ----
export function listPlatformPayrollParameters(): Promise<{ data: PayrollParameterRecord[] }> {
  return platformApiFetch("/admin/payroll-parameters");
}

export function createPlatformPayrollParameter(input: CreatePayrollParameterInput): Promise<unknown> {
  return platformApiFetch("/admin/payroll-parameters", { method: "POST", body: input });
}

// ---- Facturacion electronica de una empresa, configurada por el operador (sin entrar a su cuenta) ----

export interface CompanyNumberingResolution {
  id: string;
  documentType: string;
  resolutionNumber: string;
  prefix: string;
  rangeFrom: number;
  rangeTo: number;
  currentNumber: number;
  validFrom: string;
  validUntil: string;
  isActive: boolean;
}

export interface CompanyEinvoicingSettings {
  provider: "DIRECT" | "FACTUS" | "MATIAS";
  hasFactusCredentials: boolean;
  resolutions: CompanyNumberingResolution[];
}

export function getCompanyEinvoicing(companyId: string): Promise<CompanyEinvoicingSettings> {
  return platformApiFetch(`/admin/companies/${companyId}/einvoicing`);
}

export function createCompanyNumberingResolution(
  companyId: string,
  input: { resolutionNumber: string; prefix: string; rangeFrom: number; rangeTo: number; validFrom: string; validUntil: string; nextNumber?: number }
): Promise<CompanyNumberingResolution> {
  return platformApiFetch(`/admin/companies/${companyId}/einvoicing/numbering-resolutions`, {
    method: "POST",
    body: { ...input, documentType: "FACTURA_VENTA" },
  });
}

export function setCompanyFactusCredentials(
  companyId: string,
  credentials: { clientId: string; clientSecret: string; email: string; password: string }
): Promise<void> {
  return platformApiFetch(`/admin/companies/${companyId}/einvoicing/provider`, {
    method: "PUT",
    body: { provider: "FACTUS", factusCredentials: credentials },
  });
}
