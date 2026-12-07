/**
 * Valor en letras para la representacion grafica (como lo imprimen Siigo/Alegra):
 * 132000030.9 -> «Ciento treinta y dos millones treinta pesos m/cte con noventa centavos».
 */

const UNITS = ["", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
const TEENS = ["diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve"];
const TWENTIES = ["veinte", "veintiún", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const TENS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const HUNDREDS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];

/** 0..999, con apócope («un», «veintiún») porque siempre va antes de un sustantivo (pesos, mil, millones). */
function underThousand(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cien";
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (hundreds) parts.push(HUNDREDS[hundreds]);
  if (rest >= 30) {
    const unit = rest % 10;
    parts.push(unit ? `${TENS[Math.floor(rest / 10)]} y ${UNITS[unit]}` : TENS[Math.floor(rest / 10)]);
  } else if (rest >= 20) {
    parts.push(TWENTIES[rest - 20]);
  } else if (rest >= 10) {
    parts.push(TEENS[rest - 10]);
  } else if (rest > 0) {
    parts.push(UNITS[rest]);
  }
  return parts.join(" ");
}

/** 0..999.999 («mil», no «un mil»). */
function underMillion(n: number): string {
  const thousands = Math.floor(n / 1000);
  const rest = n % 1000;
  const head = thousands === 0 ? "" : thousands === 1 ? "mil" : `${underThousand(thousands)} mil`;
  return [head, underThousand(rest)].filter(Boolean).join(" ");
}

/** Entero en letras (hasta billones, escala larga: 10^12). */
export function integerInWords(n: number): string {
  if (n === 0) return "cero";
  const billions = Math.floor(n / 1e12);
  const millions = Math.floor((n % 1e12) / 1e6);
  const rest = n % 1e6;
  const parts: string[] = [];
  if (billions) parts.push(billions === 1 ? "un billón" : `${underMillion(billions)} billones`);
  if (millions) parts.push(millions === 1 ? "un millón" : `${underMillion(millions)} millones`);
  if (rest) parts.push(underMillion(rest));
  return parts.join(" ");
}

export function amountInWords(value: number): string {
  const cents = Math.round(Math.abs(value) * 100);
  const pesos = Math.floor(cents / 100);
  const centavos = cents % 100;
  const words = integerInWords(pesos);
  // «un millón de pesos», «dos millones de pesos», pero «un millón cien pesos».
  const exactMillions = pesos > 0 && pesos % 1e6 === 0;
  let text = `${words} ${exactMillions ? "de " : ""}${pesos === 1 ? "peso" : "pesos"} m/cte`;
  if (centavos > 0) text += ` con ${integerInWords(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
