import { ValidationError } from "../../../shared/errors/app-error";

/** Factus (y la DIAN a traves de el) rechaza el nombre de un renglon con mas de 250 caracteres. */
export const MAX_LINE_DESCRIPTION_LENGTH = 250;

/** Descripcion corregida al reenviar una factura rechazada: el texto original y el nuevo. */
export interface LineDescriptionFix {
  from: string;
  to: string;
}

/**
 * Aplica las correcciones de descripcion a los renglones extraidos del XML local. Se buscan por el
 * texto original (no por posicion: los items de la factura no tienen un orden guardado) y valida que
 * ninguno quede por encima del limite, para no gastar un envio que Factus va a rechazar.
 */
export function applyLineDescriptionFixes<T extends { description: string }>(lines: T[], fixes: LineDescriptionFix[] = []): T[] {
  const byOriginal = new Map(fixes.map((f) => [f.from.trim(), f.to.trim()]));
  const fixed = lines.map((line) => {
    const to = byOriginal.get(line.description.trim());
    return to ? { ...line, description: to } : line;
  });
  const tooLong = fixed.find((l) => l.description.length > MAX_LINE_DESCRIPTION_LENGTH);
  if (tooLong) {
    throw new ValidationError(
      `La descripción «${tooLong.description.slice(0, 60)}…» tiene ${tooLong.description.length} caracteres y la DIAN acepta máximo ${MAX_LINE_DESCRIPTION_LENGTH}. Acórtela con «Corregir y reenviar».`
    );
  }
  return fixed;
}
