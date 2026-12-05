import { apiFetch } from "../../../lib/api-client";

export interface CustomerRecord {
  id: string;
  documentType: string;
  documentNumber: string;
  name: string;
  email: string | null;
  /** Otros correos que reciben copia de la factura (pagaduria, contador...). */
  additionalEmails: string[];
  creditLimit: number;
  currentBalance: number;
  isActive: boolean;
  priceListId: string | null;
  municipalityCode: string | null;
}

export interface CreateCustomerInput {
  documentType: string;
  documentNumber: string;
  name: string;
  email?: string;
  additionalEmails?: string[];
  phone?: string;
  address?: string;
  creditLimit?: number;
  priceListId?: string;
  municipalityCode?: string;
  /** Factura electronica: "01" responsable de IVA, "ZZ" no aplica. */
  dianTaxRegimeId?: string;
  /** Factura electronica: responsabilidades fiscales separadas por coma, ej. "O-13,O-23". */
  dianTaxLevelId?: string;
}

export function listCustomers(search?: string): Promise<{ data: CustomerRecord[] }> {
  return apiFetch(`/customers${search ? `?search=${encodeURIComponent(search)}` : ""}`);
}

export function createCustomer(input: CreateCustomerInput): Promise<CustomerRecord> {
  return apiFetch("/customers", { method: "POST", body: input });
}

export function updateCustomerPriceList(id: string, priceListId: string | null): Promise<CustomerRecord> {
  return apiFetch(`/customers/${id}/price-list`, { method: "PATCH", body: { priceListId } });
}

/** Correos que reciben copia de la factura, ademas del principal. */
export function updateCustomerEmails(id: string, additionalEmails: string[]): Promise<CustomerRecord> {
  return apiFetch(`/customers/${id}/emails`, { method: "PATCH", body: { additionalEmails } });
}
