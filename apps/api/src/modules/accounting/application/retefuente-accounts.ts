/**
 * Retencion en la fuente que la empresa le practica a sus proveedores: a que subcuenta del PUC
 * (2365xx) va cada concepto y en que renglon del formulario 350 se declara. Una sola tabla para
 * los dos usos -- PostPurchaseJournalEntryUseCase acredita la subcuenta al comprar y
 * WithholdingReturnUseCase la debita al pagar el 350.
 *
 * Hasta 2026-12-15 toda la retefuente de compras iba a 236540 (la subcuenta de COMPRAS en el PUC),
 * incluida la de servicios, honorarios y arriendos. Desde entonces cada retencion guarda la cuenta
 * en que se contabilizo (PurchaseWithholding.accountCode); las anteriores (accountCode null) se
 * siguen tratando como 236540, que es donde quedaron.
 */
export type RetefuenteGroup = "COMPRAS" | "SERVICIOS" | "HONORARIOS" | "ARRENDAMIENTOS" | "OTROS";

export interface RetefuenteAccount {
  code: string;
  name: string;
  type: "LIABILITY";
}

/** Nombres EXACTOS de seed-chart-of-accounts.ts (upsertByCode no renombra una cuenta existente). */
export const RETEFUENTE_ACCOUNTS: Record<RetefuenteGroup, RetefuenteAccount> = {
  COMPRAS: { code: "236540", name: "Retencion en la fuente por pagar", type: "LIABILITY" },
  SERVICIOS: { code: "236525", name: "Retencion en la fuente - servicios", type: "LIABILITY" },
  HONORARIOS: { code: "236515", name: "Retencion en la fuente - honorarios", type: "LIABILITY" },
  ARRENDAMIENTOS: { code: "236530", name: "Retencion en la fuente - arrendamientos", type: "LIABILITY" },
  OTROS: { code: "236570", name: "Retencion en la fuente - otras retenciones", type: "LIABILITY" },
};

/** Cuenta de las retenciones contabilizadas antes de guardar la cuenta por retencion. */
export const LEGACY_RETEFUENTE_ACCOUNT = RETEFUENTE_ACCOUNTS.COMPRAS;

/** Conceptos por defecto (seed-withholding-concepts.ts). Uno creado por la empresa con otro codigo va a OTROS. */
const GROUP_BY_CONCEPT: Record<string, RetefuenteGroup> = {
  "RF-COMPRAS": "COMPRAS",
  "RF-COMBUSTIBLES": "COMPRAS",
  "RF-SERVICIOS": "SERVICIOS",
  "RF-TRANSPORTE-CARGA": "SERVICIOS",
  "RF-TRANSPORTE-PASAJEROS": "SERVICIOS",
  "RF-ASEO-VIGILANCIA": "SERVICIOS",
  "RF-TEMPORALES": "SERVICIOS",
  "RF-HOTELES": "SERVICIOS",
  "RF-CONSTRUCCION": "SERVICIOS",
  "RF-SOFTWARE": "SERVICIOS",
  "RF-HONORARIOS": "HONORARIOS",
  "RF-ARRENDAMIENTOS": "ARRENDAMIENTOS",
  "RF-ARRIENDO-MUEBLES": "ARRENDAMIENTOS",
};

export function retefuenteGroupForConcept(conceptCode: string | null | undefined): RetefuenteGroup {
  return GROUP_BY_CONCEPT[conceptCode ?? ""] ?? "OTROS";
}

export function retefuenteAccountForConcept(conceptCode: string | null | undefined): RetefuenteAccount {
  return RETEFUENTE_ACCOUNTS[retefuenteGroupForConcept(conceptCode)];
}

/** Suma la retefuente de una compra por subcuenta (accountCode null = 236540, como antes). */
export function sumRetefuenteByAccount(
  withholdings: Array<{ type: string; amount: number; accountCode?: string | null }>
): Array<{ account: RetefuenteAccount; amount: number }> {
  const totals = new Map<string, number>();
  for (const w of withholdings) {
    if (w.type !== "RETEFUENTE" || w.amount <= 0) continue;
    const code = w.accountCode ?? LEGACY_RETEFUENTE_ACCOUNT.code;
    totals.set(code, Math.round(((totals.get(code) ?? 0) + w.amount) * 100) / 100);
  }
  return [...totals.entries()].map(([code, amount]) => ({ account: retefuenteAccountByCode(code), amount }));
}

/** Cuenta por codigo (para pagar el 350); un codigo desconocido conserva el nombre generico. */
export function retefuenteAccountByCode(code: string): RetefuenteAccount {
  return Object.values(RETEFUENTE_ACCOUNTS).find((a) => a.code === code) ?? { code, name: "Retencion en la fuente por pagar", type: "LIABILITY" };
}
