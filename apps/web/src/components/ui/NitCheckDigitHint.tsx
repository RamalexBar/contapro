import { parseNitInput } from "@erp/shared-utils";

/**
 * Muestra el digito de verificacion (DV) que Contapro calcula para un NIT, para compararlo con el RUT.
 * El NIT se escribe sin DV; si se escribe con guion y el DV no coincide, avisa (el servidor no deja guardar).
 */
export function NitCheckDigitHint({ value, documentType }: { value: string; documentType: string }) {
  if (documentType !== "NIT") return null;
  const nit = parseNitInput(value);
  if (!nit || nit.base.length < 5) return null;
  if (nit.writtenCheckDigit !== null && nit.writtenCheckDigit !== nit.checkDigit) {
    return (
      <p className="mt-1 text-xs text-danger-600">
        El dígito de verificación no coincide: para {nit.base} es {nit.checkDigit}. Revise el RUT.
      </p>
    );
  }
  return (
    <p className="mt-1 text-xs text-slate-500">
      DV: <span className="font-semibold text-slate-700">{nit.checkDigit}</span> (calculado; compárelo con el RUT)
    </p>
  );
}
