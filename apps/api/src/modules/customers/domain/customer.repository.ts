export interface CreateCustomerData {
  documentType: string;
  documentNumber: string;
  name: string;
  email?: string;
  /** Copias de la factura (pagaduria, contador...). */
  additionalEmails?: string[];
  phone?: string;
  address?: string;
  creditLimit?: number;
  // Item 35 de docs/ALCANCE.md (listas de precios): lista por defecto de este cliente, usada por
  // CreateSaleUseCase/CreateQuoteUseCase cuando la venta/cotizacion no fuerza una explicita.
  priceListId?: string;
  // Item 37 de docs/ALCANCE.md (informacion exogena DIAN): codigo DANE de municipio del tercero.
  municipalityCode?: string;
  // Catalogos DIAN opcionales para facturar este cliente via proveedor tecnologico externo (ver
  // modules/electronic-invoicing/README.md). Solo dianCityId lo consume hoy Factus
  // (municipality_code); el resto (dianIdentityDocumentId/dianTypeOrganizationId/dianTaxRegimeId/
  // dianTaxLevelId) se agrego para el catalogo interno de MATIAS y quedo sin uso cuando ese
  // proveedor se elimino (2026-09-21) -- se dejan en el schema por si un proveedor futuro los
  // necesita, no se leen en ningun lado hoy.
  dianIdentityDocumentId?: string;
  dianTypeOrganizationId?: string;
  dianTaxRegimeId?: string;
  dianTaxLevelId?: string;
  dianCountryId?: string;
  dianCityId?: string;
  dianPostalCode?: string;
}

export interface CustomerRecord {
  id: string;
  documentType: string;
  documentNumber: string;
  name: string;
  // Se guarda desde el alta (create) pero hasta el item 31 (cobranza, modulo `collections`)
  // ningun caso de uso lo leia -- necesario para el checkout Wompi (customerEmail) y los
  // recordatorios de cobro.
  email: string | null;
  /** Otros correos que reciben copia de la factura (pagaduria, contador...). */
  additionalEmails: string[];
  // Item 41 de docs/ALCANCE.md (envio de documentos por WhatsApp): se guarda desde el alta pero
  // hasta este item ningun caso de uso lo leia -- mismo patron que email arriba.
  phone: string | null;
  address: string | null;
  creditLimit: number;
  currentBalance: number;
  isActive: boolean;
  priceListId: string | null;
  municipalityCode: string | null;
  dianIdentityDocumentId: string | null;
  dianTypeOrganizationId: string | null;
  dianTaxRegimeId: string | null;
  dianTaxLevelId: string | null;
  dianCountryId: string | null;
  dianCityId: string | null;
  dianPostalCode: string | null;
}

export interface ICustomerRepository {
  create(data: CreateCustomerData): Promise<CustomerRecord>;
  list(search?: string): Promise<CustomerRecord[]>;
  findByIdOrThrow(id: string): Promise<CustomerRecord>;
  /** Busqueda EXACTA (no `list(search)`, que solo busca por nombre con `contains`) -- usado para
   * "buscar o crear" un cliente por su documento (ver Customer.@@unique([companyId,
   * documentNumber])), ej. desde POST /public/v1/electronic-invoices cuando el POS externo manda
   * el comprador por documento, no por un customerId que no conoce. */
  findByDocumentNumber(documentNumber: string): Promise<CustomerRecord | null>;
  /** Endpoint angosto de un solo campo (`PATCH /customers/:id/price-list`) -- el modulo
   * `customers` no tiene edicion general hoy, mismo criterio que `PATCH /products/:id/price`. */
  updatePriceList(id: string, priceListId: string | null): Promise<CustomerRecord>;
  /** `PATCH /customers/:id/emails`: correos que reciben copia de la factura. */
  updateAdditionalEmails(id: string, additionalEmails: string[]): Promise<CustomerRecord>;
}
