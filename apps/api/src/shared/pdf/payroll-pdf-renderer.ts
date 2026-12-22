import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { amountInWords } from "../../modules/electronic-invoicing/application/amount-in-words";
import { BORDER, FILL, INK, MUTED, RULE, box, drawLogo, formatDateDmy, formatMoney } from "./pdf-style";

/**
 * Formato unico de nomina, con el mismo diseño de la factura electronica (pdfkit-ride-renderer.ts):
 * encabezado con logo + empleador + QR + recuadro del documento, recuadros de trabajador y periodo,
 * devengados y deducciones lado a lado (como Siigo), totales, neto en letras y pie legal. Lo usan el
 * desprendible de pago (documento interno) y la representacion grafica de la nomina electronica.
 */

export interface PayrollPdfLine {
  label: string;
  /** Dias u horas, ya con su unidad («15 d», «4 h»). */
  quantity?: string;
  amount: number;
}

export interface PayrollPdfData {
  /** «COMPROBANTE DE PAGO DE NÓMINA» o «NÓMINA ELECTRÓNICA (DOCUMENTO SOPORTE DE PAGO DE NÓMINA)». */
  title: string;
  /** Numero del documento («NE19») o, en el desprendible, el nombre del periodo. */
  number: string;
  status?: { label: string; color: string };
  testEnvironment?: boolean;
  watermark?: string;
  employer: {
    legalName: string;
    tradeName?: string;
    nit: string;
    address?: string;
    city?: string;
    phone?: string;
    email?: string;
    logo?: Buffer;
  };
  employee: {
    fullName: string;
    document: string;
    position?: string;
    contract?: string;
    baseSalary?: number;
    payment?: string;
    /** Filas adicionales (tipo de trabajador, salario integral, lugar de trabajo...). */
    extraRows?: Array<[string, string]>;
  };
  period: {
    label: string;
    from: Date | null;
    to: Date | null;
    paymentDate?: Date | null;
    days?: string;
    /** Fecha de ingreso, tiempo laborado, fecha de generacion... */
    extraRows?: Array<[string, string]>;
  };
  novelties?: string;
  earnings: PayrollPdfLine[];
  deductions: PayrollPdfLine[];
  grossTotal: number;
  totalDeductions: number;
  netPay: number;
  qrPayload?: string;
  uniqueCode?: { label: string; value: string };
  /** Firmas «Recibí conforme» (desprendible impreso). */
  signatures?: boolean;
  footerNotes: string[];
}

export async function renderPayrollPdf(data: PayrollPdfData): Promise<Buffer> {
  const M = 36;
  const qrPng = data.qrPayload ? await QRCode.toBuffer(data.qrPayload, { margin: 0, width: 240 }) : null;
  const doc = new PDFDocument({ size: "A4", margin: M });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const W = doc.page.width - M * 2;
  const right = M + W;
  const bottom = doc.page.height - M;

  const watermark = data.watermark ?? (data.testEnvironment ? "PRUEBAS - NO VÁLIDO COMO DOCUMENTO FISCAL" : null);
  const drawWatermark = () => {
    if (!watermark) return;
    doc.save();
    doc.fillColor(BORDER).fontSize(54).font("Helvetica-Bold").opacity(0.25);
    doc.rotate(-35, { origin: [doc.page.width / 2, doc.page.height / 2] });
    doc.text(watermark, 0, doc.page.height / 2 - 30, { width: doc.page.width, align: "center" });
    doc.restore();
    doc.opacity(1).fillColor(INK);
  };
  drawWatermark();

  // ---- Encabezado: logo | empleador | QR | recuadro del documento ----
  const top = M;
  const logoW = 120;
  const docBoxW = 160;
  const qrSize = 72;
  const qrX = right - docBoxW - 10 - qrSize;
  const hasLogo = drawLogo(doc, data.employer.logo, M, top, [logoW, 70]);
  const issuerX = hasLogo ? M + logoW + 12 : M;
  const issuerW = (qrPng ? qrX : right - docBoxW) - 12 - issuerX;

  doc.fillColor(INK).font("Helvetica-Bold").fontSize(11).text(data.employer.legalName || "(razón social no disponible)", issuerX, top, { width: issuerW });
  doc.font("Helvetica").fontSize(8).fillColor(MUTED);
  const issuerLines = [
    data.employer.tradeName,
    `NIT ${data.employer.nit || "-"}`,
    data.employer.address,
    data.employer.city,
    data.employer.phone && `Tel. ${data.employer.phone}`,
    data.employer.email,
  ].filter((l): l is string => Boolean(l));
  for (const line of issuerLines) doc.text(line, issuerX, doc.y, { width: issuerW });
  const issuerBottom = doc.y;

  if (qrPng) doc.image(qrPng, qrX, top, { width: qrSize, height: qrSize });

  const docBoxX = right - docBoxW;
  doc.font("Helvetica").fontSize(8);
  const titleH = doc.heightOfString(data.title, { width: docBoxW - 16 });
  doc.font("Helvetica-Bold").fontSize(data.number.length > 14 ? 10 : 14);
  const numberH = doc.heightOfString(data.number, { width: docBoxW - 12 });
  const docBoxH = Math.max(qrPng ? qrSize : 0, 18 + titleH + numberH + (data.status ? 14 : 0) + (data.testEnvironment ? 10 : 0));
  box(doc, docBoxX, top, docBoxW, docBoxH);
  doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(data.title, docBoxX + 8, top + 8, { width: docBoxW - 16, align: "center" });
  doc
    .fillColor(INK)
    .font("Helvetica-Bold")
    .fontSize(data.number.length > 14 ? 10 : 14)
    .text(data.number, docBoxX + 6, doc.y + 4, { width: docBoxW - 12, align: "center" });
  if (data.status) {
    doc.font("Helvetica-Bold").fontSize(7.5).fillColor(data.status.color).text(data.status.label, docBoxX + 6, doc.y + 4, { width: docBoxW - 12, align: "center" });
  }
  if (data.testEnvironment) {
    doc.font("Helvetica").fontSize(7.5).fillColor(MUTED).text("Ambiente de pruebas", docBoxX + 6, doc.y + 1, { width: docBoxW - 12, align: "center" });
  }

  let y = Math.max(issuerBottom, top + (hasLogo ? 70 : 0), top + docBoxH) + 14;

  // ---- Trabajador | periodo ----
  const periodW = 190;
  const workerW = W - periodW - 10;
  const labelW = 78;
  const rowH = (value: string, valueW: number) => Math.max(doc.font("Helvetica").fontSize(8).heightOfString(value || "-", { width: valueW }), 10) + 4;
  const row = (label: string, value: string, x: number, rowY: number, valueW: number): number => {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(INK).text(label, x, rowY, { width: labelW });
    doc.font("Helvetica").fontSize(8).fillColor(INK).text(value || "-", x + labelW, rowY, { width: valueW });
    return rowH(value, valueW);
  };
  const workerRows: Array<[string, string]> = [
    ["Trabajador", data.employee.fullName],
    ["Documento", data.employee.document],
  ];
  if (data.employee.position) workerRows.push(["Cargo", data.employee.position]);
  if (data.employee.contract) workerRows.push(["Contrato", data.employee.contract]);
  if (data.employee.baseSalary !== undefined) workerRows.push(["Salario básico", formatMoney(data.employee.baseSalary)]);
  if (data.employee.payment) workerRows.push(["Pago", data.employee.payment]);
  for (const extra of data.employee.extraRows ?? []) workerRows.push(extra);
  const periodRows: Array<[string, string]> = [
    ["Periodo", data.period.label],
    ["Desde", formatDateDmy(data.period.from)],
    ["Hasta", formatDateDmy(data.period.to)],
  ];
  if (data.period.paymentDate) periodRows.push(["Fecha de pago", formatDateDmy(data.period.paymentDate)]);
  if (data.period.days) periodRows.push(["Días", data.period.days]);
  for (const extra of data.period.extraRows ?? []) periodRows.push(extra);

  const workerValueW = workerW - 16 - labelW;
  const periodValueW = periodW - 16 - labelW;
  const measure = (rows: Array<[string, string]>, valueW: number) => rows.reduce((h, [, v]) => h + rowH(v, valueW), 0);
  const blockH = Math.max(measure(workerRows, workerValueW), measure(periodRows, periodValueW) + 14) + 14;

  box(doc, M, y, workerW, blockH);
  let ry = y + 8;
  for (const [l, v] of workerRows) ry += row(l, v, M + 8, ry, workerValueW);
  box(doc, M + workerW + 10, y, periodW, blockH);
  doc.font("Helvetica-Bold").fontSize(8).fillColor(MUTED).text("PERIODO DE PAGO", M + workerW + 18, y + 7, { width: periodW - 16, align: "center" });
  ry = y + 21;
  for (const [l, v] of periodRows) ry += row(l, v, M + workerW + 18, ry, periodValueW);
  y += blockH + 14;

  // ---- Devengados | deducciones, lado a lado ----
  const gap = 10;
  const leftW = Math.round((W - gap) * 0.56);
  const rightW = W - gap - leftW;
  const pad = 5;
  const headerH = 16;
  const lineH = (label: string, w: number) => Math.max(doc.font("Helvetica").fontSize(8).heightOfString(label, { width: w }), 9) + 7;

  const earnQtyW = 44;
  const earnAmountW = 84;
  const earnLabelW = leftW - earnQtyW - earnAmountW - pad * 2;
  const dedAmountW = 84;
  const dedLabelW = rightW - dedAmountW - pad * 2;

  const earnRows = data.earnings.map((l) => lineH(l.label, earnLabelW - pad));
  const dedRows = data.deductions.map((l) => lineH(l.label, dedLabelW - pad));
  const bodyH = Math.max(earnRows.reduce((a, b) => a + b, 0), dedRows.reduce((a, b) => a + b, 0), 18);
  const tableH = headerH + bodyH + 18;
  if (y + tableH > bottom - 140) {
    doc.addPage();
    drawWatermark();
    y = M;
  }

  const drawTable = (
    x: number,
    w: number,
    title: string,
    lines: PayrollPdfLine[],
    heights: number[],
    total: number,
    withQty: boolean,
    totalLabel: string
  ) => {
    const labelWidth = withQty ? earnLabelW : dedLabelW;
    const amountW = withQty ? earnAmountW : dedAmountW;
    box(doc, x, y, w, tableH);
    doc.save().rect(x + 0.5, y + 0.5, w - 1, headerH).fill(FILL).restore();
    doc.font("Helvetica-Bold").fontSize(8).fillColor(INK);
    doc.text(title, x + pad, y + 4.5, { width: labelWidth });
    if (withQty) doc.text("Cant.", x + pad + labelWidth, y + 4.5, { width: earnQtyW, align: "right" });
    doc.text("Valor", x + w - pad - amountW, y + 4.5, { width: amountW, align: "right" });
    let ly = y + headerH;
    doc.font("Helvetica").fontSize(8).fillColor(INK);
    if (lines.length === 0) doc.fillColor(MUTED).text("Sin conceptos", x + pad, ly + 4, { width: labelWidth });
    lines.forEach((line, i) => {
      doc.fillColor(INK).text(line.label, x + pad, ly + 4, { width: labelWidth - pad });
      if (withQty && line.quantity) doc.text(line.quantity, x + pad + labelWidth, ly + 4, { width: earnQtyW, align: "right" });
      doc.text(formatMoney(line.amount), x + w - pad - amountW, ly + 4, { width: amountW, align: "right" });
      ly += heights[i];
      doc.save().moveTo(x, ly).lineTo(x + w, ly).lineWidth(0.4).strokeColor(RULE).stroke().restore();
    });
    const totalY = y + tableH - 18;
    doc.save().rect(x + 0.5, totalY, w - 1, 17.5).fill(FILL).restore();
    doc.save().moveTo(x, totalY).lineTo(x + w, totalY).lineWidth(0.6).strokeColor(BORDER).stroke().restore();
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK);
    doc.text(totalLabel, x + pad, totalY + 5, { width: w - amountW - pad * 2 });
    doc.text(formatMoney(total), x + w - pad - amountW - 10, totalY + 5, { width: amountW + 10, align: "right" });
  };
  drawTable(M, leftW, "Devengados", data.earnings, earnRows, data.grossTotal, true, "Total devengado");
  drawTable(M + leftW + gap, rightW, "Deducciones", data.deductions, dedRows, data.totalDeductions, false, "Total deducciones");
  y += tableH + 14;

  // ---- Totales (derecha) y resumen (izquierda) ----
  const totalsW = 220;
  const summaryW = W - totalsW - 14;
  const totalRows: Array<[string, number, boolean]> = [
    ["Total devengado", data.grossTotal, false],
    ["Total deducciones", data.totalDeductions, false],
    ["NETO A PAGAR", data.netPay, true],
  ];
  const totalsH = totalRows.length * 19 + 6;
  const summary: Array<[string, string]> = [["Neto a pagar en letras", amountInWords(data.netPay)]];
  if (data.novelties) summary.push(["Novedades del periodo", data.novelties]);
  const summaryH = summary.reduce((h, [, v]) => h + 12 + doc.font("Helvetica").fontSize(8).heightOfString(v, { width: summaryW }) + 6, 0);
  if (y + Math.max(totalsH, summaryH) > bottom - 70) {
    doc.addPage();
    drawWatermark();
    y = M;
  }
  const totalsX = right - totalsW;
  box(doc, totalsX, y, totalsW, totalsH);
  let ty = y + 3;
  totalRows.forEach(([label, value, bold], i) => {
    if (bold) doc.save().rect(totalsX + 0.5, ty, totalsW - 1, 19).fill(FILL).restore();
    else if (i > 0) doc.save().moveTo(totalsX, ty).lineTo(right, ty).lineWidth(0.4).strokeColor(RULE).stroke().restore();
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 10 : 8.5).fillColor(INK);
    doc.text(label, totalsX + 8, ty + 5.5, { width: 105 });
    doc.text(formatMoney(value), totalsX + 105, ty + 5.5, { width: totalsW - 113, align: "right" });
    ty += 19;
  });
  let sy = y;
  for (const [label, value] of summary) {
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor(INK).text(`${label}:`, M, sy, { width: summaryW });
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(value, M, doc.y + 1, { width: summaryW });
    sy = doc.y + 6;
  }
  y = Math.max(sy, y + totalsH) + 14;

  // ---- Firmas (desprendible) ----
  if (data.signatures) {
    if (y + 60 > bottom - 50) {
      doc.addPage();
      drawWatermark();
      y = M;
    }
    const sigW = (W - 40) / 2;
    const sigY = y + 34;
    for (const [i, label] of ["Firma del empleador", `Recibí conforme — ${data.employee.fullName}`].entries()) {
      const x = M + i * (sigW + 40);
      doc.save().moveTo(x, sigY).lineTo(x + sigW, sigY).lineWidth(0.6).strokeColor(MUTED).stroke().restore();
      doc.font("Helvetica").fontSize(7.5).fillColor(MUTED).text(label, x, sigY + 4, { width: sigW, align: "center" });
      if (i === 1) doc.text(data.employee.document, x, doc.y + 1, { width: sigW, align: "center" });
    }
    y = sigY + 30;
  }

  // ---- Pie: codigo unico y notas, pegado al final de la pagina si cabe ----
  const footer: Array<{ text: string; bold?: boolean }> = [];
  if (data.uniqueCode?.value) footer.push({ text: `${data.uniqueCode.label}: ${data.uniqueCode.value}`, bold: true });
  for (const note of data.footerNotes) footer.push({ text: note });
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
