import type { WithholdingConceptRecord } from "../domain/withholding-concept.repository";

export interface WithholdingDecision {
  applies: boolean;
  /** Tarifa a usar (la de no declarante si corresponde). */
  ratePercent: number;
  /** Por que no se practica (base por debajo del minimo). */
  reason?: string;
}

const formatCop = (value: number) => `$${Math.round(value).toLocaleString("es-CO")}`;

/** Calidad tributaria del proveedor que lo exime de retencion en la fuente. */
export interface SupplierTaxStatus {
  simpleTaxRegime: boolean;
  selfWithholder: boolean;
  largeTaxpayer: boolean;
}

/**
 * Por que no se le practica retencion en la fuente al proveedor, o null si se le practica: regimen
 * simple (art. 911 E.T.), autorretenedor y gran contribuyente. La ReteIVA y la ReteICA no cambian.
 */
export function retefuenteExemption(status: SupplierTaxStatus | undefined): string | null {
  if (!status) return null;
  const labels = [
    status.simpleTaxRegime ? "regimen simple" : null,
    status.selfWithholder ? "autorretenedor" : null,
    status.largeTaxpayer ? "gran contribuyente" : null,
  ].filter((l): l is string => l !== null);
  return labels.length > 0 ? labels.join(", ") : null;
}

/**
 * Si la empresa (compradora) le practica una retencion a su proveedor y con que tarifa:
 *
 * - Base minima: la retencion solo se practica si el pago alcanza `minBaseUvt` UVT (Decreto 572 de
 *   2025: compras desde 10 UVT, servicios desde 2 UVT, honorarios desde cualquier valor). En la
 *   ReteIVA el minimo se mide sobre el valor de la compra antes de IVA, no sobre el IVA.
 * - Tarifa: la de no declarante cuando el proveedor no declara renta y el concepto la tiene (servicios
 *   6 % en vez de 4 %, compras 3,5 % en vez de 2,5 %, honorarios 10 % en vez de 11 %). Solo en retencion
 *   en la fuente; ReteIVA y ReteICA no dependen de eso.
 *
 * Sin UVT del año (falta la fila de parametros) no se puede medir el minimo: se practica.
 */
export function resolvePurchaseWithholding(params: {
  concept: Pick<WithholdingConceptRecord, "type" | "ratePercent" | "minBaseUvt" | "nonDeclarantRatePercent" | "code">;
  /** Base de la retencion (en ReteIVA, el IVA). */
  base: number;
  /** Subtotal de la compra antes de IVA. */
  purchaseSubtotal: number;
  supplierDeclarant: boolean;
  uvt: number | null;
  /** Regimen simple, autorretenedor o gran contribuyente: sin retencion en la fuente. */
  supplierTaxStatus?: SupplierTaxStatus;
}): WithholdingDecision {
  const { concept, uvt } = params;
  const exemption = concept.type === "RETEFUENTE" ? retefuenteExemption(params.supplierTaxStatus) : null;
  if (exemption) {
    return {
      applies: false,
      ratePercent: concept.ratePercent,
      reason: `${concept.code}: el proveedor es ${exemption}, no se le practica retencion en la fuente`,
    };
  }
  const ratePercent =
    concept.type === "RETEFUENTE" && !params.supplierDeclarant && concept.nonDeclarantRatePercent !== null
      ? concept.nonDeclarantRatePercent
      : concept.ratePercent;

  if (concept.minBaseUvt > 0 && uvt && uvt > 0) {
    const minimum = concept.minBaseUvt * uvt;
    const measured = concept.type === "RETEIVA" ? params.purchaseSubtotal : params.base;
    if (measured < minimum) {
      return {
        applies: false,
        ratePercent,
        reason: `${concept.code}: ${formatCop(measured)} no alcanza la base minima de ${concept.minBaseUvt} UVT (${formatCop(minimum)})`,
      };
    }
  }
  return { applies: true, ratePercent };
}
