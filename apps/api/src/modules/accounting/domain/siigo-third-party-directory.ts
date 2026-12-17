/** Terceros de la empresa por numero de documento, para amarrar cada linea de un comprobante
 * importado de Siigo a su cliente, proveedor o empleado en Contapro (ver ImportSiigoEntriesUseCase). */
export interface SiigoThirdPartyIndex {
  /** Clave: documento normalizado (solo digitos, sin digito de verificacion). Valor: id. */
  customers: Map<string, string>;
  suppliers: Map<string, string>;
  employees: Map<string, string>;
  /** NIT de la propia empresa normalizado: sus lineas (ej. capital social) quedan sin tercero. */
  companyDocument: string | null;
}

export interface ISiigoThirdPartyDirectory {
  loadIndex(): Promise<SiigoThirdPartyIndex>;
  createCustomer(data: { document: string; name: string }): Promise<string>;
  createSupplier(data: { document: string; name: string }): Promise<string>;
}

/** "900.438.286-5", "900438286 - 5" y "900438286" son el mismo tercero: 900438286. */
export function normalizeDocument(value: string | null | undefined): string {
  const raw = String(value ?? "").trim();
  const withoutDv = raw.includes("-") ? raw.slice(0, raw.indexOf("-")) : raw;
  return withoutDv.replace(/\D/g, "");
}

/** NIT de persona juridica: 9 digitos que empiezan por 8 o 9. Lo demas se trata como cedula. */
export function documentTypeFor(document: string): "NIT" | "CC" {
  return /^[89]\d{8}$/.test(document) ? "NIT" : "CC";
}
