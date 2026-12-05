import { parseNitInput } from "@erp/shared-utils";
import { ValidationError } from "./errors/app-error";

/**
 * NIT tal como se guarda: solo numeros, sin DV, puntos ni espacios ("900.438.286-5" -> "900438286").
 * El DV se calcula cada vez que hace falta (factura electronica, documento soporte). Si se escribio un
 * DV que no corresponde, se rechaza: casi siempre es un NIT mal digitado. Otros tipos de documento
 * (CC, CE...) solo se recortan.
 */
export function normalizeNitForStorage(documentType: string | undefined, value: string): string {
  if ((documentType ?? "NIT") !== "NIT") return value.trim();
  const nit = parseNitInput(value);
  if (!nit) return value.trim();
  if (nit.writtenCheckDigit !== null && nit.writtenCheckDigit !== nit.checkDigit) {
    throw new ValidationError(
      `El digito de verificacion de ${value.trim()} no coincide: para el NIT ${nit.base} debe ser ${nit.checkDigit}. Revise el RUT.`
    );
  }
  return nit.base;
}
