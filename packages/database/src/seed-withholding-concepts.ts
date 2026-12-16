import type { Prisma } from "@prisma/client";

/**
 * Conceptos de retencion (WithholdingConcept) con los que arranca cada empresa -- tarifas
 * comunes de mercado, editables despues por la empresa (ver accounting.routes.ts). El de ICA
 * queda deliberadamente como placeholder: la tarifa real depende del municipio/actividad
 * economica de cada empresa, imposible de acertar con un solo valor por defecto (ver
 * docs/ALCANCE.md, item 29).
 */
export const DEFAULT_WITHHOLDING_CONCEPTS = [
  // Bases en UVT y tarifas del Decreto 572 de 2025 (vigente de nuevo desde el 1 de julio de 2026, tras
  // la suspension del Consejo de Estado entre mayo y junio de 2026). nonDeclarantRatePercent = tarifa
  // si el proveedor no declara renta. Editables por la empresa.
  { code: "RF-COMPRAS", name: "Compras generales", type: "RETEFUENTE" as const, ratePercent: 2.5, minBaseUvt: 10, nonDeclarantRatePercent: 3.5 },
  { code: "RF-SERVICIOS", name: "Servicios generales", type: "RETEFUENTE" as const, ratePercent: 4, minBaseUvt: 2, nonDeclarantRatePercent: 6 },
  { code: "RF-HONORARIOS", name: "Honorarios", type: "RETEFUENTE" as const, ratePercent: 11, minBaseUvt: 0, nonDeclarantRatePercent: 10 },
  { code: "RF-ARRENDAMIENTOS", name: "Arrendamiento de inmuebles (local, oficina, bodega)", type: "RETEFUENTE" as const, ratePercent: 3.5, minBaseUvt: 10, nonDeclarantRatePercent: null },
  // 2026-12-15: resto de conceptos comunes para pyme (pedido de la contadora de TecniNacional). Las
  // empresas que ya existian los reciben por la migracion 20261215180000_more_withholding_concepts.
  { code: "RF-ARRIENDO-MUEBLES", name: "Arrendamiento de maquinaria y equipo", type: "RETEFUENTE" as const, ratePercent: 4, minBaseUvt: 0, nonDeclarantRatePercent: null },
  { code: "RF-TRANSPORTE-CARGA", name: "Transporte de carga (fletes, acarreos)", type: "RETEFUENTE" as const, ratePercent: 1, minBaseUvt: 2, nonDeclarantRatePercent: null },
  { code: "RF-TRANSPORTE-PASAJEROS", name: "Transporte de pasajeros terrestre", type: "RETEFUENTE" as const, ratePercent: 3.5, minBaseUvt: 10, nonDeclarantRatePercent: null },
  { code: "RF-ASEO-VIGILANCIA", name: "Aseo y vigilancia", type: "RETEFUENTE" as const, ratePercent: 2, minBaseUvt: 2, nonDeclarantRatePercent: null },
  { code: "RF-TEMPORALES", name: "Empresas de servicios temporales", type: "RETEFUENTE" as const, ratePercent: 1, minBaseUvt: 2, nonDeclarantRatePercent: null },
  { code: "RF-HOTELES", name: "Hoteles y restaurantes", type: "RETEFUENTE" as const, ratePercent: 3.5, minBaseUvt: 2, nonDeclarantRatePercent: null },
  { code: "RF-CONSTRUCCION", name: "Contratos de construccion", type: "RETEFUENTE" as const, ratePercent: 2, minBaseUvt: 10, nonDeclarantRatePercent: null },
  { code: "RF-SOFTWARE", name: "Software y soporte informatico", type: "RETEFUENTE" as const, ratePercent: 3.5, minBaseUvt: 0, nonDeclarantRatePercent: null },
  { code: "RF-COMBUSTIBLES", name: "Compra de combustibles", type: "RETEFUENTE" as const, ratePercent: 0.1, minBaseUvt: 0, nonDeclarantRatePercent: null },
  { code: "ICA-GENERAL", name: "ICA (ajustar tarifa a tu municipio/actividad)", type: "RETEICA" as const, ratePercent: 1, minBaseUvt: 0, nonDeclarantRatePercent: null },
  { code: "IVA-RETE", name: "Retencion de IVA (compras)", type: "RETEIVA" as const, ratePercent: 15, minBaseUvt: 10, nonDeclarantRatePercent: null },
  { code: "IVA-RETE-SERV", name: "Retencion de IVA (servicios)", type: "RETEIVA" as const, ratePercent: 15, minBaseUvt: 2, nonDeclarantRatePercent: null },
];

/**
 * Siembra los conceptos de retencion por defecto para UNA empresa (idempotente, upsert por
 * companyId+code -- seguro de re-ejecutar, no pisa una tarifa que la empresa ya haya editado
 * desde la UI). Dos llamadores: RegisterCompanyUseCase (apps/api) justo despues de crear una
 * empresa nueva, y el loop de backfill en seedBase() (prisma/seed-base.ts) para empresas que ya
 * existian antes de este item. Vive en @erp/database (no en prisma/seed-base.ts, un script que
 * apps/api no puede importar) para que ambos llamadores reusen la misma lista.
 */
export async function seedDefaultWithholdingConcepts(prisma: Prisma.TransactionClient, companyId: string) {
  for (const concept of DEFAULT_WITHHOLDING_CONCEPTS) {
    await prisma.withholdingConcept.upsert({
      where: { companyId_code: { companyId, code: concept.code } },
      create: { companyId, ...concept },
      update: {},
    });
  }
}
