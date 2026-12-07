import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { RideDocumentData } from "../application/ride-data-mapper";
import { amountInWords } from "../application/amount-in-words";

/**
 * Layout unico de RIDE (representacion grafica en PDF), reusado por los 5 tipos de documento DIAN
 * -- mismo patron "motor generico + adaptador por tipo" que ya usan
 * signAndQueueElectronicDocument/PollDianSubmissionsUseCase. Generado con `pdfkit` (Node puro, sin
 * navegador headless) en vez de HTML->PDF, consistente con el resto del modulo (sobre SOAP armado
 * a mano en vez del paquete `soap`). El logo llega ya decodificado en `issuer.logo` (se guarda en
 * la BD como data URL), asi que el render nunca hace I/O de red. Es una representacion NO OFICIAL: el formato del QR y el layout en si no estan
 * validados contra el Anexo Tecnico DIAN vigente -- ver README del modulo.
 */

const PAGE_MARGIN = 50;

function formatMoney(value: string | number | undefined): string {
  const n = typeof value === "string" ? Number(value) : (value ?? 0);
  return `$ ${n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 4575 -> «4.575», 2.5 -> «2,5». */
function formatQuantity(value: string): string {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("es-CO", { maximumFractionDigits: 4 }) : value;
}

/** dd/mm/aaaa, como se leen las fechas en Colombia. */
function formatDate(date: Date): string {
  const iso = date.toISOString().slice(0, 10);
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Fecha de emision en hora de Colombia (UTC-5, sin horario de verano): con toISOString a secas, lo
 * emitido despues de las 7 p. m. salia con la fecha del dia siguiente. Las fechas de la resolucion
 * son fechas calendario guardadas a medianoche UTC y siguen con formatDate. */
function formatIssueDate(date: Date): string {
  return formatDate(new Date(date.getTime() - 5 * 60 * 60 * 1000));
}

/** Estado del documento en palabras del cliente (no el codigo interno). */
function statusLabel(status: string): string {
  if (status === "ACCEPTED") return "Validada por la DIAN";
  if (status === "REJECTED") return "Rechazada por la DIAN";
  if (status === "PREVIEW") return "Borrador (todavía no se ha enviado a la DIAN)";
  return "Pendiente de validacion DIAN";
}

/** Texto al pie de la representacion grafica (salvo que el documento traiga el suyo). */
const DEFAULT_FOOTER =
  "Representación gráfica de un documento electrónico. Puede verificar su validez con el CUFE en catalogo-vpfe.dian.gov.co.";

/** Dibuja el logo si es una imagen valida; un logo corrupto no debe tumbar el PDF entero. */
function drawLogo(doc: PDFKit.PDFDocument, logo: Buffer | undefined, x: number, y: number, box: [number, number]): boolean {
  if (!logo) return false;
  try {
    doc.image(logo, x, y, { fit: box, align: "center", valign: "center" });
    return true;
  } catch {
    return false;
  }
}

/** Telefono, WhatsApp, correo, web e Instagram del negocio en una sola linea. */
function contactLine(issuer: RideDocumentData["issuer"]): string {
  return [
    issuer.phone && `Tel. ${issuer.phone}`,
    issuer.whatsapp && `WhatsApp ${issuer.whatsapp}`,
    issuer.email,
    issuer.website,
    issuer.instagram,
  ]
    .filter(Boolean)
    .join(" -- ");
}

/** Colores del documento: gris pizarra sobrio, como las facturas de Siigo/Alegra. */
const INK = "#0f172a";
const MUTED = "#475569";
const BORDER = "#cbd5e1";
const FILL = "#f1f5f9";

/** Color del estado DIAN en el recuadro del numero. */
function statusColor(status: string): string {
  if (status === "ACCEPTED") return "#15803d";
  if (status === "REJECTED") return "#b91c1c";
  return "#b45309";
}

/** Recuadro con borde redondeado suave. */
function box(doc: PDFKit.PDFDocument, x: number, y: number, w: number, h: number, fill?: string): void {
  doc.save();
  doc.lineWidth(0.6).strokeColor(BORDER);
  if (fill) doc.roundedRect(x, y, w, h, 3).fillAndStroke(fill, BORDER);
  else doc.roundedRect(x, y, w, h, 3).stroke();
  doc.restore();
}

/**
 * Representacion grafica A4 (factura, notas, documento soporte, nomina). Diseño 2026-12-06 al estilo
 * de Siigo, a pedido del usuario: encabezado con logo + emisor + QR pequeño + recuadro del numero,
 * recuadros de adquirente y fechas, tabla con bordes, total en letras y el texto legal al pie.
 */
export async function renderRidePdf(data: RideDocumentData): Promise<Buffer> {
  const M = 36;
  // Sin payload (vista previa) no hay QR: lo asigna la DIAN/Factus al emitir.
  const qrPngBuffer = data.qrPayload ? await QRCode.toBuffer(data.qrPayload, { margin: 0, width: 240 }) : null;

  const doc = new PDFDocument({ size: "A4", margin: M });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const W = doc.page.width - M * 2;
  const right = M + W;
  const bottom = doc.page.height - M;

  const watermark = data.watermark ?? (data.environment === "HABILITACION" ? "PRUEBAS - NO VÁLIDO COMO DOCUMENTO FISCAL" : null);
  const drawWatermark = () => {
    if (!watermark) return;
    doc.save();
    doc.fillColor("#cbd5e1").fontSize(54).font("Helvetica-Bold").opacity(0.25);
    doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
    doc.text(watermark, 0, doc.page.height / 2 - 30, { width: doc.page.width, align: "center" });
    doc.restore();
    doc.opacity(1).fillColor(INK);
  };
  drawWatermark();

  // ---- Encabezado: logo | emisor | QR | recuadro del documento ----
  const top = M;
  const logoW = 120;
  const docBoxW = 150;
  const qrSize = 72;
  const qrX = right - docBoxW - 10 - qrSize;
  const hasLogo = drawLogo(doc, data.issuer.logo, M, top, [logoW, 70]);
  const issuerX = hasLogo ? M + logoW + 12 : M;
  const issuerW = (qrPngBuffer ? qrX : right - docBoxW) - 12 - issuerX;

  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(data.issuer.legalName || "(razón social no disponible)", issuerX, top, { width: issuerW });
  doc.font("Helvetica").fontSize(8).fillColor(MUTED);
  const issuerLines = [
    data.issuer.tradeName,
    `NIT ${data.issuer.nit || "-"}`,
    [data.issuer.taxRegime, data.issuer.fiscalResponsibilities].filter(Boolean).join(" - "),
    data.issuer.address,
    [data.issuer.municipality, data.issuer.department].filter(Boolean).join(" - "),
    [data.issuer.phone && `Tel. ${data.issuer.phone}`, data.issuer.whatsapp && `WhatsApp ${data.issuer.whatsapp}`].filter(Boolean).join(" · "),
    data.issuer.email,
    [data.issuer.website, data.issuer.instagram].filter(Boolean).join(" · "),
  ].filter((l): l is string => Boolean(l));
  for (const line of issuerLines) doc.text(line, issuerX, doc.y, { width: issuerW });
  const issuerBottom = doc.y;

  if (qrPngBuffer) doc.image(qrPngBuffer, qrX, top, { width: qrSize, height: qrSize });

  // Recuadro del documento: tipo, numero y estado DIAN.
  const docBoxX = right - docBoxW;
  doc.font("Helvetica").fontSize(8.5);
  const labelH = doc.heightOfString(data.documentTypeLabel, { width: docBoxW - 16 });
  const docBoxH = Math.max(qrSize, 26 + labelH + 30);
  box(doc, docBoxX, top, docBoxW, docBoxH);
  doc.fillColor(MUTED).text(data.documentTypeLabel, docBoxX + 8, top + 10, { width: docBoxW - 16, align: "center" });
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(14).text(`No. ${data.fullNumber}`, docBoxX + 6, doc.y + 4, { width: docBoxW - 12, align: "center" });
  doc.font("Helvetica-Bold").fontSize(7.5).fillColor(statusColor(data.status)).text(statusLabel(data.status), docBoxX + 6, doc.y + 4, { width: docBoxW - 12, align: "center" });
  if (data.environment === "HABILITACION") {
    doc.font("Helvetica").fillColor(MUTED).text("Ambiente de pruebas", docBoxX + 6, doc.y + 1, { width: docBoxW - 12, align: "center" });
  }

  let y = Math.max(issuerBottom, top + (hasLogo ? 70 : 0), top + docBoxH) + 14;

  // ---- Adquirente | fechas ----
  const datesW = 175;
  const partyW = W - datesW - 10;
  const row = (label: string, value: string, x: number, rowY: number, labelW: number, valueW: number): number => {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(INK).text(label, x, rowY, { width: labelW });
    doc.font("Helvetica").fontSize(8).fillColor(INK).text(value || "-", x + labelW, rowY, { width: valueW });
    return Math.max(doc.heightOfString(value || "-", { width: valueW }), 10) + 4;
  };
  const partyRows: Array<[string, string]> = [
    [data.counterpartyLabel, data.counterparty.name],
    [data.counterparty.documentType ?? "Documento", data.counterparty.documentNumber],
  ];
  const dateRows: Array<[string, string]> = [["Emisión", formatIssueDate(data.issueDate)]];
  if (data.paymentLabel) dateRows.push(["Forma de pago", data.paymentLabel]);

  const measure = (rows: Array<[string, string]>, valueW: number) =>
    rows.reduce((h, [, v]) => h + Math.max(doc.font("Helvetica").fontSize(8).heightOfString(v || "-", { width: valueW }), 10) + 4, 0);
  const partyValueW = partyW - 16 - 70;
  const dateValueW = datesW - 16 - 70;
  const blockH = Math.max(measure(partyRows, partyValueW), measure(dateRows, dateValueW) + 14) + 14;

  box(doc, M, y, partyW, blockH);
  let ry = y + 8;
  for (const [l, v] of partyRows) ry += row(l, v, M + 8, ry, 70, partyValueW);

  box(doc, M + partyW + 10, y, datesW, blockH);
  doc.font("Helvetica-Bold").fontSize(8).fillColor(MUTED).text("FECHAS", M + partyW + 18, y + 7, { width: datesW - 16, align: "center" });
  ry = y + 21;
  for (const [l, v] of dateRows) ry += row(l, v, M + partyW + 18, ry, 70, dateValueW);

  y += blockH + 14;

  // ---- Renglones ----
  const cols = [
    { key: "n", title: "#", w: 22, align: "center" as const },
    { key: "description", title: "Descripción", w: W - 22 - 52 - 82 - 38 - 92, align: "left" as const },
    { key: "qty", title: "Cantidad", w: 52, align: "right" as const },
    { key: "unit", title: "Vr. unitario", w: 82, align: "right" as const },
    { key: "tax", title: "IVA", w: 38, align: "right" as const },
    { key: "total", title: "Vr. total", w: 92, align: "right" as const },
  ];
  const pad = 4;
  const descW = cols[1].w - pad * 2;

  const drawTableHeader = () => {
    box(doc, M, y, W, 16, FILL);
    let x = M;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(INK);
    for (const c of cols) {
      doc.text(c.title, x + pad, y + 4.5, { width: c.w - pad * 2, align: c.align === "left" ? "left" : c.align });
      x += c.w;
    }
    y += 16;
  };

  if (data.lines.length > 0) {
    drawTableHeader();
    doc.font("Helvetica").fontSize(8);
    data.lines.forEach((line, i) => {
      const h = Math.max(doc.heightOfString(line.description || " ", { width: descW }), 9) + 8;
      if (y + h > bottom - 40) {
        doc.addPage();
        drawWatermark();
        y = M;
        drawTableHeader();
        doc.font("Helvetica").fontSize(8);
      }
      const values = [
        String(i + 1),
        line.description,
        line.quantity ? formatQuantity(line.quantity) : "",
        line.unitPrice ? formatMoney(line.unitPrice) : "",
        line.taxPercent !== undefined && Number(line.taxPercent) > 0 ? `${Number(line.taxPercent)}%` : "",
        formatMoney(line.total),
      ];
      let x = M;
      doc.fillColor(INK);
      cols.forEach((c, ci) => {
        doc.text(values[ci], x + pad, y + 4, { width: c.w - pad * 2, align: c.align });
        x += c.w;
      });
      y += h;
      doc.save().moveTo(M, y).lineTo(right, y).lineWidth(0.4).strokeColor("#e2e8f0").stroke().restore();
    });
    // Borde exterior de la ultima pagina de la tabla no es necesario: las lineas separan cada renglon.
    y += 12;
  }

  // ---- Totales (derecha) y resumen (izquierda) ----
  const totalsW = 200;
  const summaryW = W - totalsW - 14;
  const totalRows: Array<[string, string, boolean]> = [];
  if (data.subtotal !== undefined) totalRows.push(["Subtotal", data.subtotal, false]);
  if (data.taxTotal !== undefined) totalRows.push(["IVA", data.taxTotal, false]);
  totalRows.push([data.documentTypeLabel.includes("NÓMINA") ? "Total" : "Total a pagar", data.total, true]);
  const totalsH = totalRows.length * 18 + 6;

  const summary: Array<[string, string]> = [];
  if (data.lines.length > 0) summary.push(["Total ítems", String(data.lines.length)]);
  summary.push(["Valor en letras", amountInWords(Number(data.total))]);
  if (data.observation) summary.push(["Observaciones", data.observation]);
  const summaryH = summary.reduce(
    (h, [, v]) => h + 12 + doc.font("Helvetica").fontSize(8).heightOfString(v, { width: summaryW }) + 6,
    0
  );
  if (y + Math.max(totalsH, summaryH) > bottom - 70) {
    doc.addPage();
    drawWatermark();
    y = M;
  }

  const totalsX = right - totalsW;
  box(doc, totalsX, y, totalsW, totalsH);
  let ty = y + 3;
  totalRows.forEach(([label, value, bold], i) => {
    if (bold) {
      doc.save().rect(totalsX + 0.5, ty, totalsW - 1, 18).fill(FILL).restore();
    } else if (i > 0) {
      doc.save().moveTo(totalsX, ty).lineTo(right, ty).lineWidth(0.4).strokeColor("#e2e8f0").stroke().restore();
    }
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 9.5 : 8.5).fillColor(INK);
    doc.text(label, totalsX + 8, ty + 5, { width: 90 });
    doc.text(formatMoney(value), totalsX + 90, ty + 5, { width: totalsW - 98, align: "right" });
    ty += 18;
  });

  let sy = y;
  for (const [label, value] of summary) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text(`${label}:`, M, sy, { width: summaryW });
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(value, M, doc.y + 1, { width: summaryW });
    sy = doc.y + 6;
  }
  y = Math.max(sy, y + totalsH) + 10;

  // ---- Pie: resolucion, CUFE y nota legal, pegado al final de la pagina si cabe ----
  const footer: Array<{ text: string; bold?: boolean }> = [];
  if (data.resolution) {
    const r = data.resolution;
    footer.push({
      text:
        `Resolución DIAN No. ${r.resolutionNumber}, prefijo ${r.prefix}, del ${r.prefix}${r.rangeFrom} al ${r.prefix}${r.rangeTo}, ` +
        `vigente del ${formatDate(r.validFrom)} al ${formatDate(r.validUntil)}.`,
      bold: true,
    });
  }
  if (data.issuer.economicActivity) footer.push({ text: `Actividad económica (CIIU) ${data.issuer.economicActivity}.` });
  if (data.uniqueCodeLabel && data.uniqueCode) footer.push({ text: `${data.uniqueCodeLabel}: ${data.uniqueCode}`, bold: true });
  if (data.issuer.receiptFooter) footer.push({ text: data.issuer.receiptFooter });
  footer.push({ text: data.footerNote ?? DEFAULT_FOOTER });

  doc.fontSize(7);
  const footerH = footer.reduce((h, f) => h + doc.font(f.bold ? "Helvetica-Bold" : "Helvetica").heightOfString(f.text, { width: W }) + 2, 0) + 8;
  if (y + footerH > bottom) {
    doc.addPage();
    drawWatermark();
    y = M;
  }
  let fy = Math.max(y, bottom - footerH);
  doc.save().moveTo(M, fy).lineTo(right, fy).lineWidth(0.4).strokeColor(BORDER).stroke().restore();
  fy += 6;
  for (const f of footer) {
    doc.font(f.bold ? "Helvetica-Bold" : "Helvetica").fontSize(7).fillColor(MUTED).text(f.text, M, fy, { width: W, align: "center" });
    fy = doc.y + 2;
  }

  doc.end();
  return done;
}

/**
 * Tirilla termica (80mm de ancho, altura variable segun el contenido) para imprimir en el
 * mostrador con una impresora termica comun -- la mayoria de esas impresoras se instalan como una
 * impresora normal del sistema operativo (driver del fabricante), asi que un PDF angosto impreso
 * a escala 100% desde el navegador/lector de PDF sale correcto en el rollo, sin necesidad de
 * hablarle a la impresora en ESC/POS directamente. Mismos datos que renderRidePdf (RideDocumentData),
 * layout de una sola columna en vez del de dos columnas de la version A4. Misma advertencia de
 * representacion NO OFICIAL que renderRidePdf.
 */

const THERMAL_WIDTH = 226.77; // 80mm en puntos (72pt = 1 pulgada)
const THERMAL_MARGIN = 12;
const THERMAL_QR_SIZE = 100;
const THERMAL_LOGO_HEIGHT = 50;

function estimateThermalHeight(data: RideDocumentData): number {
  const headerHeight = 120;
  const perLineHeight = 26; // descripcion + cant/precio/total en su propio renglon
  const totalsHeight = 50;
  const qrBlockHeight = data.qrPayload ? THERMAL_QR_SIZE + 45 : 0;
  const footerHeight = 40;
  const habilitacionBanner = data.environment === "HABILITACION" ? 18 : 0;
  // Logo + datos del negocio + textos propios del tiquete (~38 caracteres por renglon a 7pt).
  const textLines = (text?: string) => (text ? Math.ceil(text.length / 38) : 0);
  const issuer = data.issuer;
  const businessHeight =
    (issuer.logo ? THERMAL_LOGO_HEIGHT + 6 : 0) +
    9 * (textLines(issuer.tradeName ? issuer.legalName : undefined) +
      textLines([issuer.address, issuer.municipality].filter(Boolean).join(", ")) +
      textLines(contactLine(issuer)) +
      textLines(issuer.receiptHeader) +
      textLines(issuer.receiptFooter) +
      textLines(data.paymentLabel ? `Forma de pago: ${data.paymentLabel}` : undefined) +
      textLines(data.observation ? `Observaciones: ${data.observation}` : undefined));
  // +15% de colchon: mejor que sobre un poco de papel en blanco a que el contenido se corte o
  // pdfkit agregue una segunda pagina (ver test "single-page" en pdfkit-ride-renderer.spec.ts).
  const raw = headerHeight + businessHeight + data.lines.length * perLineHeight + totalsHeight + qrBlockHeight + footerHeight + habilitacionBanner;
  return Math.round(raw * 1.15);
}

export async function renderThermalReceiptPdf(data: RideDocumentData): Promise<Buffer> {
  // Sin QR cuando es un comprobante de venta sin factura electronica (ver mapSaleToReceiptData).
  const qrPngBuffer = data.qrPayload ? await QRCode.toBuffer(data.qrPayload, { margin: 1, width: THERMAL_QR_SIZE }) : null;

  const doc = new PDFDocument({ size: [THERMAL_WIDTH, estimateThermalHeight(data)], margin: THERMAL_MARGIN });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const pageWidth = doc.page.width - THERMAL_MARGIN * 2;

  function twoCol(left: string, right: string, opts?: { bold?: boolean; size?: number }) {
    const size = opts?.size ?? 7;
    doc.font(opts?.bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
    const y = doc.y;
    doc.text(left, THERMAL_MARGIN, y, { width: pageWidth * 0.55 });
    doc.text(right, THERMAL_MARGIN + pageWidth * 0.55, y, { width: pageWidth * 0.45, align: "right" });
    doc.moveDown(0.4);
    // Las dos llamadas de arriba posicionan x explicitamente -- sin este reset, doc.x queda a
    // mitad de pagina y una llamada de texto "flotante" (sin x/y explicitos) despues de esta
    // hereda ese x, generando un cuadro de texto corrido hacia la derecha que en pdfkit puede
    // recortar contenido en vez de solo desbordar. Bug real encontrado: el CUFE quedaba truncado
    // en la tirilla por exactamente esto (ver pdfkit-ride-renderer.spec.ts).
    doc.x = THERMAL_MARGIN;
  }

  if (data.environment === "HABILITACION") {
    doc.fontSize(7).font("Helvetica-Bold").fillColor("#999999");
    doc.text("AMBIENTE DE PRUEBAS - NO VÁLIDO COMO FACTURA", { width: pageWidth, align: "center" });
    doc.fillColor("black");
    doc.moveDown(0.3);
  }

  const issuer = data.issuer;
  if (drawLogo(doc, issuer.logo, THERMAL_MARGIN, doc.y, [pageWidth, THERMAL_LOGO_HEIGHT])) {
    doc.x = THERMAL_MARGIN;
    doc.y += THERMAL_LOGO_HEIGHT + 6;
  }
  // Nombre comercial (el que ve el cliente) arriba; la razon social debajo, como en el RUT.
  doc.fontSize(11).font("Helvetica-Bold").text(issuer.tradeName || issuer.legalName || "(razon social no disponible)", { width: pageWidth, align: "center" });
  if (issuer.tradeName) doc.fontSize(7).font("Helvetica").text(issuer.legalName, { width: pageWidth, align: "center" });
  doc.fontSize(8).font("Helvetica").text(`NIT: ${issuer.nit || "-"}`, { width: pageWidth, align: "center" });
  doc.fontSize(7).font("Helvetica");
  const address = [issuer.address, issuer.municipality].filter(Boolean).join(", ");
  if (address) doc.text(address, { width: pageWidth, align: "center" });
  const contact = contactLine(issuer);
  if (contact) doc.text(contact, { width: pageWidth, align: "center" });
  if (issuer.receiptHeader) {
    doc.moveDown(0.2);
    doc.text(issuer.receiptHeader, { width: pageWidth, align: "center" });
  }
  doc.moveDown(0.3);
  doc.fontSize(9).font("Helvetica-Bold").text(data.documentTypeLabel, { width: pageWidth, align: "center" });
  doc.fontSize(8).font("Helvetica").text(`No. ${data.fullNumber}`, { width: pageWidth, align: "center" });
  doc.moveDown(0.4);

  doc.fontSize(7).font("Helvetica");
  doc.text(`Fecha: ${formatIssueDate(data.issueDate)}`, { width: pageWidth });
  doc.text(`${data.counterpartyLabel}: ${data.counterparty.name || "-"}`, { width: pageWidth });
  doc.text(`${data.counterparty.documentType ?? "Doc."}: ${data.counterparty.documentNumber || "-"}`, { width: pageWidth });
  doc.moveDown(0.3);
  doc.moveTo(THERMAL_MARGIN, doc.y).lineTo(THERMAL_MARGIN + pageWidth, doc.y).strokeColor("#000000").stroke();
  doc.moveDown(0.3);

  for (const line of data.lines) {
    doc.fontSize(7).font("Helvetica-Bold").text(line.description, THERMAL_MARGIN, doc.y, { width: pageWidth });
    const qtyPrice = line.quantity ? `${line.quantity} x ${formatMoney(line.unitPrice)}` : "";
    twoCol(qtyPrice, formatMoney(line.total));
  }

  doc.moveTo(THERMAL_MARGIN, doc.y).lineTo(THERMAL_MARGIN + pageWidth, doc.y).strokeColor("#000000").stroke();
  doc.moveDown(0.3);

  if (data.subtotal !== undefined) twoCol("Subtotal", formatMoney(data.subtotal));
  if (data.taxTotal !== undefined) twoCol("Impuestos", formatMoney(data.taxTotal));
  twoCol("TOTAL", formatMoney(data.total), { bold: true, size: 9 });
  doc.moveDown(0.4);

  if (data.paymentLabel) doc.fontSize(7).font("Helvetica").text(`Forma de pago: ${data.paymentLabel}`, { width: pageWidth });
  if (data.observation) doc.fontSize(7).font("Helvetica").text(`Observaciones: ${data.observation}`, { width: pageWidth });
  if (data.paymentLabel || data.observation) doc.moveDown(0.4);

  if (qrPngBuffer) {
    const qrX = THERMAL_MARGIN + (pageWidth - THERMAL_QR_SIZE) / 2;
    const qrTop = doc.y;
    doc.image(qrPngBuffer, qrX, qrTop, { width: THERMAL_QR_SIZE, height: THERMAL_QR_SIZE });
    doc.y = qrTop + THERMAL_QR_SIZE + 6;

    doc.fontSize(6).font("Helvetica").text(`${data.uniqueCodeLabel}: ${data.uniqueCode}`, { width: pageWidth, align: "center" });
    doc.moveDown(0.4);
  }
  doc.fontSize(6).fillColor("#666666").text(
    data.footerNote ?? DEFAULT_FOOTER,
    { width: pageWidth, align: "center" }
  );
  doc.fillColor("black").fontSize(8).font("Helvetica-Bold").text(issuer.receiptFooter || "GRACIAS POR SU COMPRA", { width: pageWidth, align: "center" });

  doc.end();
  return done;
}
