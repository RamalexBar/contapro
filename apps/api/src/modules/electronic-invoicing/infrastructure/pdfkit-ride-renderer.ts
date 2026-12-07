import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import type { RideDocumentData } from "../application/ride-data-mapper";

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

export async function renderRidePdf(data: RideDocumentData): Promise<Buffer> {
  // Sin payload (vista previa) no hay QR: lo asigna la DIAN/Factus al emitir.
  const qrPngBuffer = data.qrPayload ? await QRCode.toBuffer(data.qrPayload, { margin: 1, width: 140 }) : null;

  const doc = new PDFDocument({ size: "A4", margin: PAGE_MARGIN });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const pageWidth = doc.page.width - PAGE_MARGIN * 2;

  const watermark = data.watermark ?? (data.environment === "HABILITACION" ? "PRUEBAS - NO VÁLIDO COMO DOCUMENTO FISCAL" : null);
  if (watermark) {
    doc.save();
    doc.fillColor("#cccccc").fontSize(60).opacity(0.3);
    doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
    doc.text(watermark, 0, doc.page.height / 2 - 30, {
      width: doc.page.width,
      align: "center",
    });
    doc.restore();
    doc.opacity(1).fillColor("black");
    // save/restore no devuelve el cursor: sin esto el encabezado arranca debajo de la marca de agua.
    doc.x = PAGE_MARGIN;
    doc.y = PAGE_MARGIN;
  }

  // Logo arriba a la derecha (el bloque de texto del emisor ocupa el 65% izquierdo).
  drawLogo(doc, data.issuer.logo, PAGE_MARGIN + pageWidth - 140, PAGE_MARGIN, [140, 60]);
  doc.x = PAGE_MARGIN;
  doc.y = PAGE_MARGIN;

  doc.fontSize(16).font("Helvetica-Bold").text(data.issuer.legalName || "(razon social no disponible)", { width: pageWidth * 0.65 });
  if (data.issuer.tradeName) doc.fontSize(10).font("Helvetica").text(data.issuer.tradeName, { width: pageWidth * 0.65 });
  doc.fontSize(10).font("Helvetica").text(`NIT: ${data.issuer.nit || "-"}`);
  if (data.issuer.economicActivity) doc.fontSize(9).font("Helvetica").text(`Actividad economica (CIIU): ${data.issuer.economicActivity}`);
  const addressLine = [data.issuer.address, data.issuer.municipality, data.issuer.department].filter(Boolean).join(", ");
  if (addressLine) doc.fontSize(9).font("Helvetica").text(addressLine, { width: pageWidth * 0.65 });
  const regimeLine = [data.issuer.taxRegime, data.issuer.fiscalResponsibilities].filter(Boolean).join(" -- ");
  if (regimeLine) doc.fontSize(9).font("Helvetica").text(regimeLine, { width: pageWidth * 0.65 });
  const contact = contactLine(data.issuer);
  if (contact) doc.fontSize(9).font("Helvetica").text(contact, { width: pageWidth * 0.65 });
  // Si el logo es mas alto que el bloque de texto, el resto arranca debajo del logo.
  if (data.issuer.logo) doc.y = Math.max(doc.y, PAGE_MARGIN + 64);
  doc.moveDown(0.5);
  doc.fontSize(14).font("Helvetica-Bold").text(data.documentTypeLabel);
  doc.moveDown(0.5);

  const infoTop = doc.y;
  doc.fontSize(10).font("Helvetica");
  doc.text(`Número: ${data.fullNumber}`);
  doc.text(`Fecha de emisión: ${formatIssueDate(data.issueDate)}`);
  if (data.environment === "HABILITACION") doc.text("Ambiente: pruebas (habilitación)");
  doc.text(`Estado: ${statusLabel(data.status)}`);
  if (data.uniqueCodeLabel) doc.text(`${data.uniqueCodeLabel}: ${data.uniqueCode}`, { width: pageWidth * 0.65 });
  if (data.resolution) {
    const r = data.resolution;
    doc.fontSize(8).font("Helvetica").fillColor("#444444").text(
      `Resolución DIAN No. ${r.resolutionNumber}: autoriza del ${r.prefix}${r.rangeFrom} al ${r.prefix}${r.rangeTo}, ` +
        `vigente del ${formatDate(r.validFrom)} al ${formatDate(r.validUntil)}`,
      { width: pageWidth * 0.65 }
    );
    doc.fillColor("black").fontSize(10);
  }

  if (qrPngBuffer) doc.image(qrPngBuffer, PAGE_MARGIN + pageWidth - 140, infoTop, { width: 140, height: 140 });
  doc.moveDown(1);

  doc.fontSize(11).font("Helvetica-Bold").text(`${data.counterpartyLabel}:`);
  doc.fontSize(10).font("Helvetica");
  doc.text(data.counterparty.name || "-");
  doc.text(`${data.counterparty.documentType ?? "Doc."}: ${data.counterparty.documentNumber || "-"}`);
  doc.moveDown(1);
  // La tabla siempre arranca debajo del QR (140pt), aunque el bloque de la izquierda sea corto.
  doc.y = Math.max(doc.y, infoTop + 150);

  if (data.lines.length > 0) {
    // Cada renglon mide lo que mida su descripcion: con una altura fija, las descripciones largas
    // (obras, servicios) se montaban sobre el renglon siguiente.
    const right = PAGE_MARGIN + pageWidth;
    const cols = {
      description: { x: PAGE_MARGIN, w: pageWidth * 0.44 },
      qty: { x: PAGE_MARGIN + pageWidth * 0.46, w: pageWidth * 0.08 },
      unit: { x: PAGE_MARGIN + pageWidth * 0.55, w: pageWidth * 0.15 },
      tax: { x: PAGE_MARGIN + pageWidth * 0.71, w: pageWidth * 0.07 },
      total: { x: PAGE_MARGIN + pageWidth * 0.79, w: pageWidth * 0.21 },
    };
    const bottom = doc.page.height - PAGE_MARGIN;

    const drawHeader = () => {
      doc.font("Helvetica-Bold").fontSize(9).fillColor("black");
      const headerY = doc.y;
      doc.rect(PAGE_MARGIN, headerY - 3, pageWidth, 16).fill("#f1f5f9");
      doc.fillColor("black");
      doc.text("Descripción", cols.description.x + 2, headerY, { width: cols.description.w });
      doc.text("Cant.", cols.qty.x, headerY, { width: cols.qty.w, align: "right" });
      doc.text("Valor unit.", cols.unit.x, headerY, { width: cols.unit.w, align: "right" });
      doc.text("IVA", cols.tax.x, headerY, { width: cols.tax.w, align: "right" });
      doc.text("Total", cols.total.x, headerY, { width: cols.total.w - 2, align: "right" });
      doc.y = headerY + 18;
      doc.font("Helvetica").fontSize(9);
    };

    drawHeader();
    for (const line of data.lines) {
      const rowHeight = doc.heightOfString(line.description || " ", { width: cols.description.w });
      if (doc.y + rowHeight > bottom - 20) {
        doc.addPage();
        doc.y = PAGE_MARGIN;
        drawHeader();
      }
      const rowY = doc.y;
      doc.text(line.description, cols.description.x + 2, rowY, { width: cols.description.w });
      doc.text(line.quantity ? formatQuantity(line.quantity) : "", cols.qty.x, rowY, { width: cols.qty.w, align: "right" });
      doc.text(line.unitPrice ? formatMoney(line.unitPrice) : "", cols.unit.x, rowY, { width: cols.unit.w, align: "right" });
      doc.text(line.taxPercent !== undefined ? `${Number(line.taxPercent)}%` : "", cols.tax.x, rowY, { width: cols.tax.w, align: "right" });
      doc.text(formatMoney(line.total), cols.total.x, rowY, { width: cols.total.w - 2, align: "right" });
      const nextY = rowY + rowHeight + 4;
      doc.moveTo(PAGE_MARGIN, nextY).lineTo(right, nextY).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
      doc.y = nextY + 4;
    }
    doc.x = PAGE_MARGIN;
    doc.moveDown(0.5);
  }


  // Totales: etiqueta a la izquierda y valor alineado a la derecha, debajo de la columna Total.
  const totalsLabelX = PAGE_MARGIN + pageWidth * 0.55;
  const totalsValueX = PAGE_MARGIN + pageWidth * 0.75;
  const totalsValueW = pageWidth * 0.25 - 2;
  if (doc.y > doc.page.height - PAGE_MARGIN - 60) {
    doc.addPage();
    doc.y = PAGE_MARGIN;
  }
  const totalRow = (label: string, value: string, bold = false) => {
    const y = doc.y;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 10);
    doc.text(label, totalsLabelX, y, { width: totalsValueX - totalsLabelX });
    doc.text(formatMoney(value), totalsValueX, y, { width: totalsValueW, align: "right" });
    doc.y = y + (bold ? 16 : 14);
  };
  if (data.subtotal !== undefined) totalRow("Subtotal", data.subtotal);
  if (data.taxTotal !== undefined) totalRow("Impuestos (IVA)", data.taxTotal);
  doc.moveTo(totalsLabelX, doc.y).lineTo(PAGE_MARGIN + pageWidth, doc.y).strokeColor("#94a3b8").lineWidth(0.5).stroke();
  doc.y += 4;
  totalRow("Total a pagar", data.total, true);
  doc.x = PAGE_MARGIN;


  if (data.paymentLabel || data.observation) {
    doc.moveDown(1);
    doc.fontSize(9);
    if (data.paymentLabel) {
      doc.font("Helvetica-Bold").text("Forma de pago: ", PAGE_MARGIN, doc.y, { continued: true, width: pageWidth });
      doc.font("Helvetica").text(data.paymentLabel);
    }
    if (data.observation) {
      doc.font("Helvetica-Bold").text("Observaciones: ", PAGE_MARGIN, doc.y, { continued: true, width: pageWidth });
      doc.font("Helvetica").text(data.observation);
    }
  }

  doc.moveDown(2);
  doc.fontSize(7).font("Helvetica").fillColor("#666666");
  doc.text(data.footerNote ?? DEFAULT_FOOTER, PAGE_MARGIN, doc.y, { width: pageWidth });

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
