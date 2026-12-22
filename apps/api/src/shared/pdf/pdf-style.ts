/**
 * Estilo comun de los PDF «bonitos» de Contapro (factura electronica y nomina): gris pizarra sobrio
 * como las facturas de Siigo/Alegra, recuadros de borde suave y logo opcional. Lo comparten
 * electronic-invoicing/infrastructure/pdfkit-ride-renderer.ts y shared/pdf/payroll-pdf-renderer.ts
 * para que la nomina se vea igual que la factura.
 */
export const INK = "#0f172a";
export const MUTED = "#475569";
export const BORDER = "#cbd5e1";
export const FILL = "#f1f5f9";
export const RULE = "#e2e8f0";

/** Recuadro con borde redondeado suave. */
export function box(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number, fill?: string): void {
  doc.save();
  doc.lineWidth(0.6).strokeColor(BORDER);
  if (fill) doc.roundedRect(x, y, w, h, 3).fillAndStroke(fill, BORDER);
  else doc.roundedRect(x, y, w, h, 3).stroke();
  doc.restore();
}

/** Dibuja el logo si es una imagen valida; un logo corrupto no debe tumbar el PDF entero. */
export function drawLogo(doc: PDFKit.PDFDocument, logo: Buffer | undefined, x: number, y: number, fit: [number, number]): boolean {
  if (!logo) return false;
  try {
    doc.image(logo, x, y, { fit, align: "center", valign: "center" });
    return true;
  } catch {
    return false;
  }
}

/** dd/mm/aaaa, como se leen las fechas en Colombia. */
export function formatDateDmy(date: Date | null | undefined): string {
  if (!date) return "-";
  const iso = date.toISOString().slice(0, 10);
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** $ 1.234.567,89 (siempre con centavos, como la factura). */
export function formatMoney(value: string | number | undefined): string {
  const n = typeof value === "string" ? Number(value) : (value ?? 0);
  return `$ ${n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

