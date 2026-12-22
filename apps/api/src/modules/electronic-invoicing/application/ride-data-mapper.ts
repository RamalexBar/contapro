import type { ElectronicInvoiceWithXml } from "../domain/electronic-invoice.repository";
import type { ElectronicCreditNoteWithXml } from "../domain/electronic-credit-note.repository";
import type { ElectronicDebitNoteWithXml } from "../domain/electronic-debit-note.repository";
import type { ElectronicSupportDocumentWithXml } from "../domain/electronic-support-document.repository";
import type { ElectronicPayrollWithXml } from "../domain/electronic-payroll.repository";
import type { DianDocumentType, NumberingResolutionRecord } from "../domain/invoice-numbering-resolution.repository";
import { calculateTax, findDaneMunicipality, round2 } from "@erp/shared-utils";
import { extractNoteReason, extractPayrollDocument, extractUblDocument, type ExtractedLine } from "./xml-document-extractor";

/**
 * Forma unica de datos para el RIDE (PDF), compartida por los 5 tipos de documento -- ver
 * infrastructure/pdfkit-ride-renderer.ts (el layout se escribe una sola vez). Cada funcion
 * mapXxxToRideData de este archivo adapta un tipo de documento a esta forma, parseando el
 * xmlContent ya guardado (ver xml-document-extractor.ts) porque los tipos de dominio
 * *Record/*WithXml son deliberadamente minimos y no duplican comprador/totales/lineas.
 */
export interface RideDocumentData {
  documentTypeLabel: string;
  fullNumber: string;
  uniqueCodeLabel: string;
  uniqueCode: string;
  issueDate: Date;
  environment: "HABILITACION" | "PRODUCCION";
  status: string;
  signed: boolean;
  issuer: RideIssuer;
  counterpartyLabel: string;
  counterparty: { documentType?: string; documentNumber: string; name: string; address?: string; city?: string; phone?: string; email?: string };
  /** Filas extra del recuadro de fechas (p. ej. «Fecha operación» del documento soporte). */
  extraDateRows?: Array<[string, string]>;
  /** Retenciones practicadas (documento soporte): se muestran restando del total. */
  withholdings?: Array<{ label: string; amount: string }>;
  /** Total menos retenciones. */
  netPayable?: string;
  lines: ExtractedLine[];
  subtotal?: string;
  taxTotal?: string;
  total: string;
  qrPayload: string;
  /** Null solo para nomina electronica (numeracion separada, sin InvoiceNumberingResolution --
   * ver README del modulo, punto 12). Para los otros 4 tipos, null unicamente si la resolucion ya
   * no existe en el momento de imprimir (no deberia pasar en la practica). */
  resolution: RideResolutionInfo | null;
  /** Texto del pie en vez del aviso de representacion grafica (comprobante sin factura electronica). */
  footerNote?: string;
  /** «Contado - Transferencia», «Crédito - vence 2026-12-31» (facturas de «Factura electronica»). */
  paymentLabel?: string;
  observation?: string;
  /** Marca de agua diagonal (p. ej. vista previa). Sin ella, solo se marca el ambiente de pruebas. */
  watermark?: string;
}

const PAYMENT_METHOD_LABEL: Record<string, string> = { CASH: "Efectivo", TRANSFER: "Transferencia", CARD: "Tarjeta" };

/** Forma de pago impresa en el PDF de una factura de «Factura electronica». */
export function manualPaymentLabel(billing: NonNullable<ElectronicInvoiceWithXml["manualBilling"]>): string {
  if (billing.paymentForm === "CREDIT") {
    return billing.dueDate ? `Crédito - vence ${billing.dueDate.toISOString().slice(0, 10)}` : "Crédito";
  }
  const method = billing.paymentMethod ? PAYMENT_METHOD_LABEL[billing.paymentMethod] : undefined;
  return method ? `Contado - ${method}` : "Contado";
}

/** nit/legalName siguen viniendo del XML ya firmado (identidad legal del documento, no cambia
 * despues de emitido) -- el resto son datos de visualizacion tomados de la Company EN VIVO al
 * momento de imprimir (Company.address/municipality/department/taxRegime/fiscalResponsibilities),
 * agregados 2026-09-22 a pedido del usuario porque el Anexo Tecnico DIAN exige mostrarlos en el
 * encabezado de la representacion grafica y hasta ahora solo se mostraba nit+razon social. */
export interface RideIssuer {
  nit: string;
  legalName: string;
  address?: string;
  municipality?: string;
  department?: string;
  taxRegime?: string;
  fiscalResponsibilities?: string;
  phone?: string;
  email?: string;
  /** Datos del negocio (Configuracion -> Datos de la empresa), agregados 2026-10-22. */
  tradeName?: string;
  economicActivity?: string;
  whatsapp?: string;
  website?: string;
  instagram?: string;
  receiptHeader?: string;
  receiptFooter?: string;
  /** Logo ya decodificado (PNG/JPG) desde el data URL de Company.logoUrl. */
  logo?: Buffer;
}

/** Datos de la resolucion DIAN vigente para el tipo de documento, para el bloque "Resolucion DIAN
 * No. X, autoriza del PREFIJO-desde al PREFIJO-hasta, vigente hasta FECHA" que exige el Anexo
 * Tecnico en el encabezado -- antes no se mostraba en absoluto. */
export interface RideResolutionInfo {
  resolutionNumber: string;
  prefix: string;
  rangeFrom: number;
  rangeTo: number;
  validFrom: Date;
  validUntil: Date;
}

/** Subconjunto de Company que estos mappers necesitan para completar RideIssuer -- se pasa desde
 * el controller (ya hace su propia lectura de Company para otros PDFs, ver
 * getCompanyOrThrow en suppliers.controller.ts, mismo criterio). */
export interface RideCompanyInfo {
  address: string | null;
  municipality: string | null;
  department: string | null;
  taxRegime: string | null;
  fiscalResponsibilities: string | null;
  phone: string | null;
  email: string | null;
  // Opcionales: no todos los call-sites/specs los traen.
  name?: string | null;
  economicActivity?: string | null;
  whatsapp?: string | null;
  website?: string | null;
  instagram?: string | null;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  /** Data URL "data:image/png;base64,..." guardado en la BD (ver modules/company). */
  logoUrl?: string | null;
}

/** Decodifica el logo guardado como data URL; cualquier otra cosa (URL http vieja, basura) se
 * ignora: el PDF nunca hace I/O de red durante el render. */
export function decodeLogoDataUrl(logoUrl: string | null | undefined): Buffer | undefined {
  const match = logoUrl?.match(/^data:image\/(png|jpeg);base64,(.+)$/);
  return match ? Buffer.from(match[2], "base64") : undefined;
}

function withCompanyInfo(issuer: { nit: string; legalName: string }, company: RideCompanyInfo): RideIssuer {
  return {
    nit: issuer.nit,
    legalName: issuer.legalName,
    address: company.address ?? undefined,
    municipality: company.municipality ?? undefined,
    department: company.department ?? undefined,
    taxRegime: company.taxRegime ?? undefined,
    fiscalResponsibilities: company.fiscalResponsibilities ?? undefined,
    phone: company.phone ?? undefined,
    email: company.email ?? undefined,
    tradeName: company.name && company.name !== issuer.legalName ? company.name : undefined,
    economicActivity: company.economicActivity ?? undefined,
    whatsapp: company.whatsapp ?? undefined,
    website: company.website ?? undefined,
    instagram: company.instagram ?? undefined,
    receiptHeader: company.receiptHeader ?? undefined,
    receiptFooter: company.receiptFooter ?? undefined,
    logo: decodeLogoDataUrl(company.logoUrl),
  };
}

/** Ubica, entre las resoluciones de la empresa, la que emitio este numero -- por prefijo + rango
 * (una empresa puede tener resoluciones vencidas/reemplazadas ademas de la vigente, asi que no
 * basta con tomar "la activa"). Best-effort para el RIDE (NO OFICIAL): si no encuentra calce
 * exacto de rango, cae al primer prefijo que coincida. Compartida por el controller (PDFs on
 * demand) y SendInvoiceWhatsAppUseCase (envio automatico), ver ambos call-sites. */
export function findResolutionForFullNumber(
  resolutions: NumberingResolutionRecord[],
  documentType: DianDocumentType,
  fullNumber: string
): RideResolutionInfo | null {
  const candidates = resolutions.filter((r) => r.documentType === documentType && fullNumber.startsWith(r.prefix));
  const exact = candidates.find((r) => {
    const n = Number(fullNumber.slice(r.prefix.length));
    return Number.isFinite(n) && n >= r.rangeFrom && n <= r.rangeTo;
  });
  const match = exact ?? candidates[0];
  if (!match) return null;
  return {
    resolutionNumber: match.resolutionNumber,
    prefix: match.prefix,
    rangeFrom: match.rangeFrom,
    rangeTo: match.rangeTo,
    validFrom: match.validFrom,
    validUntil: match.validUntil,
  };
}

/** Cadena best-effort para el QR -- formato SIN VERIFICAR contra el Anexo Tecnico DIAN (que
 * ademas exige una URL de consulta publica no disponible sin credenciales de produccion), ver
 * README del modulo. */
export function buildQrPayload(fullNumber: string, issueDate: Date, issuerNit: string, total: string, uniqueCode: string): string {
  const dateStr = issueDate.toISOString().slice(0, 10);
  return `NumFac:${fullNumber}|FecFac:${dateStr}|NitFac:${issuerNit}|ValFac:${total}|${uniqueCode}`;
}

/** Datos de la venta para la tirilla cuando no hay factura electronica (ver mapSaleToReceiptData). */
export interface SaleReceiptSource {
  number: number;
  createdAt: Date;
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  total: number;
  /** `total` del renglon antes de IVA, para que los renglones sumen el subtotal impreso. */
  items: Array<{ productName: string; quantity: number; unitPrice: number; total: number }>;
  payments: Array<{ method: string; amount: number }>;
  customer: { name: string; documentType?: string; documentNumber: string } | null;
}

const money = (value: number) => value.toFixed(2);

/**
 * Tirilla de una venta que NO tiene factura electronica: la DIAN todavia no esta configurada, o
 * la generacion fallo (la venta se guarda igual, ver CreateSaleUseCase). Antes el boton "Imprimir
 * tirilla" del POS fallaba con 404 en ese caso; ahora sale un "Comprobante de venta" con los mismos
 * datos (empresa, productos, totales), sin QR ni CUFE y con la leyenda de que no es factura.
 */
export function mapSaleToReceiptData(
  sale: SaleReceiptSource,
  issuer: { nit: string; legalName: string },
  company: RideCompanyInfo
): RideDocumentData {
  return {
    documentTypeLabel: "COMPROBANTE DE VENTA",
    fullNumber: String(sale.number),
    uniqueCodeLabel: "",
    uniqueCode: "",
    issueDate: sale.createdAt,
    environment: "PRODUCCION",
    status: "COMPLETED",
    signed: false,
    issuer: withCompanyInfo(issuer, company),
    counterpartyLabel: "Cliente",
    counterparty: sale.customer ?? { name: "Consumidor final", documentNumber: "222222222222" },
    lines: sale.items.map((item) => ({
      description: item.productName,
      quantity: String(item.quantity),
      unitPrice: money(item.unitPrice),
      total: money(item.total),
    })),
    subtotal: money(sale.subtotal - sale.discountTotal),
    taxTotal: money(sale.taxTotal),
    total: money(sale.total),
    qrPayload: "",
    resolution: null,
    footerNote: "Este comprobante no es una factura electronica.",
  };
}

export function mapInvoiceToRideData(doc: ElectronicInvoiceWithXml, company: RideCompanyInfo, resolution: RideResolutionInfo | null): RideDocumentData {
  const parsed = extractUblDocument(doc.xmlContent);
  const total = parsed.total ?? "0.00";
  // Con Factus, el XML guardado es el firmado por el proveedor: su numero, QR y resolucion son los
  // legales (el fullNumber local solo fue la referencia que Contapro le envio).
  const fullNumber = parsed.documentNumber ?? doc.fullNumber;
  return {
    documentTypeLabel: "FACTURA ELECTRÓNICA DE VENTA",
    fullNumber,
    uniqueCodeLabel: "CUFE",
    uniqueCode: doc.cufe,
    issueDate: doc.issueDate,
    environment: parsed.environment,
    status: doc.status,
    signed: doc.signedXmlContent !== null,
    issuer: withCompanyInfo({ nit: parsed.supplier.documentNumber, legalName: parsed.supplier.name }, company),
    counterpartyLabel: "Adquirente",
    counterparty: parsed.customer,
    lines: parsed.lines,
    subtotal: parsed.subtotal,
    taxTotal: parsed.taxAmount,
    total,
    qrPayload: parsed.qrCode ?? buildQrPayload(fullNumber, doc.issueDate, parsed.supplier.documentNumber, total, doc.cufe),
    resolution: parsed.resolution ?? resolution,
    ...(doc.manualBilling
      ? { paymentLabel: manualPaymentLabel(doc.manualBilling), ...(doc.manualBilling.observation ? { observation: doc.manualBilling.observation } : {}) }
      : {}),
  };
}

export function mapNoteToRideData(
  doc: ElectronicCreditNoteWithXml | ElectronicDebitNoteWithXml,
  kind: "CREDIT" | "DEBIT",
  company: RideCompanyInfo,
  resolution: RideResolutionInfo | null,
): RideDocumentData {
  const parsed = extractUblDocument(doc.xmlContent);
  const reason = extractNoteReason(doc.xmlContent);
  const total = parsed.total ?? "0.00";
  const uniqueCode = doc.cude;
  return {
    documentTypeLabel: kind === "CREDIT" ? "NOTA CRÉDITO ELECTRÓNICA" : "NOTA DÉBITO ELECTRÓNICA",
    fullNumber: doc.fullNumber,
    uniqueCodeLabel: "CUDE",
    uniqueCode,
    issueDate: doc.issueDate,
    environment: parsed.environment,
    status: doc.status,
    signed: doc.signedXmlContent !== null,
    issuer: withCompanyInfo({ nit: parsed.supplier.documentNumber, legalName: parsed.supplier.name }, company),
    counterpartyLabel: "Adquirente",
    counterparty: parsed.customer,
    lines: reason ? [{ description: reason, total }] : [],
    subtotal: parsed.subtotal,
    taxTotal: parsed.taxAmount,
    total,
    qrPayload: buildQrPayload(doc.fullNumber, doc.issueDate, parsed.supplier.documentNumber, total, uniqueCode),
    resolution,
  };
}

/** Documento soporte: roles invertidos respecto a factura (la propia empresa es
 * AccountingCustomerParty, el proveedor es AccountingSupplierParty -- ver
 * ubl-support-document-xml-builder.ts). Sin lineas: ese builder no las incluye hoy (hueco
 * preexistente, ver README) -- el RIDE muestra solo el resumen de totales. */
export function mapSupportDocumentToRideData(doc: ElectronicSupportDocumentWithXml, company: RideCompanyInfo, resolution: RideResolutionInfo | null): RideDocumentData {
  const parsed = extractUblDocument(doc.xmlContent);
  const { counterpartyDetails, ...details } = supportDocumentDetailsFromRequest(doc.providerRequest);
  const total = parsed.total ?? "0.00";
  return {
    documentTypeLabel: "DOCUMENTO SOPORTE EN ADQUISICIONES A SUJETOS NO OBLIGADOS A FACTURAR",
    footerNote:
      "A este documento se le aplican las normas relativas al documento soporte en adquisiciones efectuadas a sujetos no obligados a facturar (Resolución DIAN 167 de 30 de diciembre de 2021). Puede verificar su validez con el CUDS en catalogo-vpfe.dian.gov.co.",
    fullNumber: doc.fullNumber,
    uniqueCodeLabel: "CUDS",
    uniqueCode: doc.cuds,
    issueDate: doc.issueDate,
    environment: parsed.environment,
    status: doc.status,
    signed: doc.signedXmlContent !== null,
    issuer: withCompanyInfo({ nit: parsed.customer.documentNumber, legalName: parsed.customer.name }, company),
    counterpartyLabel: "Proveedor",
    counterparty: { ...parsed.supplier, ...counterpartyDetails },
    lines: [],
    subtotal: parsed.subtotal,
    taxTotal: parsed.taxAmount,
    total,
    qrPayload: buildQrPayload(doc.fullNumber, doc.issueDate, parsed.customer.documentNumber, total, doc.cuds),
    resolution,
    ...details,
  };
}

/** Lo que se envio al proveedor tecnologico para un documento soporte (ver ThirdPartySupportDocumentInput). */
interface SupportDocumentRequest {
  observation?: string;
  provider?: { address?: string | null; email?: string | null; phone?: string | null; municipalityCode?: string | null };
  lines?: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    discountPercent?: number;
    taxPercent: number;
    withholdings?: Array<{ type: string; ratePercent: number }>;
  }>;
  withholdings?: Array<{ type: string; ratePercent: number }>;
  total?: number;
  creditAmount?: number;
  dueDate?: string | null;
  operationDate?: string | null;
}

const WITHHOLDING_LABEL: Record<string, string> = { RETEFUENTE: "ReteFuente", RETEICA: "ReteICA", RETEIVA: "ReteIVA" };
const pct = (n: number) => `${n.toLocaleString("es-CO", { maximumFractionDigits: 3 })} %`;
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Renglones, retenciones por renglon, forma de pago, fecha de la operacion y direccion del proveedor del
 * documento soporte, tomados de lo que se envio a la DIAN por Factus -- los mismos datos que muestra
 * Siigo en su representacion grafica (el XML guardado no trae los renglones).
 */
type SupportDocumentDetails = Partial<RideDocumentData> & { counterpartyDetails?: Partial<RideDocumentData["counterparty"]> };

export function supportDocumentDetailsFromRequest(raw: string | null): SupportDocumentDetails {
  if (!raw) return {};
  let req: SupportDocumentRequest;
  try {
    req = JSON.parse(raw) as SupportDocumentRequest;
  } catch {
    return {};
  }
  if (!Array.isArray(req.lines)) return {};

  let subtotal = 0;
  let taxTotal = 0;
  const withheld = new Map<string, number>();
  const lines: ExtractedLine[] = req.lines.map((line) => {
    const base = round2(line.quantity * line.unitPrice * (1 - (line.discountPercent ?? 0) / 100));
    const tax = calculateTax(base, line.taxPercent);
    subtotal = round2(subtotal + base);
    taxTotal = round2(taxTotal + tax);
    const rules = (line.withholdings ?? req.withholdings ?? []).filter((w) => w.ratePercent > 0 && WITHHOLDING_LABEL[w.type]);
    for (const w of rules) {
      const label = `${WITHHOLDING_LABEL[w.type]} ${pct(w.ratePercent)}`;
      const amount = round2(((w.type === "RETEIVA" ? tax : base) * w.ratePercent) / 100);
      if (amount > 0) withheld.set(label, round2((withheld.get(label) ?? 0) + amount));
    }
    const retLabel = rules.map((w) => `${WITHHOLDING_LABEL[w.type]} ${pct(w.ratePercent)}`).join(", ");
    return {
      description: retLabel ? `${line.description}\nRetención: ${retLabel}` : line.description,
      quantity: String(line.quantity),
      unitPrice: money(line.unitPrice),
      taxPercent: money(line.taxPercent),
      taxAmount: money(tax),
      total: money(base),
    };
  });
  const withholdings = [...withheld].map(([label, amount]) => ({ label, amount: money(amount) }));
  const total = round2(subtotal + taxTotal);
  const withheldTotal = round2(withholdings.reduce((s, w) => s + Number(w.amount), 0));

  // Como Siigo: las condiciones de pago se expresan sobre el neto (total menos retenciones).
  const net = round2(total - withheldTotal);
  const credit = Math.min(req.creditAmount ?? 0, net);
  const due = credit > 0 && req.dueDate ? dmy(req.dueDate.slice(0, 10)) : null;
  const cop = (n: number) => `$ ${n.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const paymentLabel =
    credit <= 0
      ? `Efectivo ${cop(net)}`
      : credit >= net
        ? `Crédito ${cop(credit)}`
        : `Efectivo ${cop(round2(net - credit))} y crédito ${cop(credit)}`;

  const p = req.provider;
  const municipality = findDaneMunicipality(p?.municipalityCode ?? null);
  return {
    lines,
    subtotal: money(subtotal),
    taxTotal: money(taxTotal),
    total: money(total),
    ...(withholdings.length > 0 ? { withholdings, netPayable: money(round2(total - withheldTotal)) } : {}),
    paymentLabel,
    ...(req.observation ? { observation: req.observation } : {}),
    extraDateRows: [
      ["Vencimiento", due ?? "--"],
      ...(req.operationDate ? [["Operación", `${dmy(req.operationDate.slice(0, 10))} (acumulado semanal)`] as [string, string]] : []),
    ],
    counterpartyDetails: {
      address: p?.address ?? undefined,
      city: municipality ? `${municipality.name} - ${municipality.department}` : undefined,
      phone: p?.phone ?? undefined,
      email: p?.email ?? undefined,
    },
  };
}

/** Nomina no tiene InvoiceNumberingResolution (numeracion propia, ver README punto 12) --
 * resolution siempre null aqui. */
export function mapPayrollToRideData(doc: ElectronicPayrollWithXml, company: RideCompanyInfo): RideDocumentData {
  const parsed = extractPayrollDocument(doc.xmlContent);
  const netPay = parsed.netPay ?? "0.00";
  return {
    documentTypeLabel: "NÓMINA ELECTRÓNICA (COMPROBANTE INDIVIDUAL)",
    fullNumber: doc.fullNumber,
    uniqueCodeLabel: "CUNE",
    uniqueCode: doc.cune,
    issueDate: doc.issueDate,
    environment: parsed.environment,
    status: doc.status,
    signed: doc.signedXmlContent !== null,
    issuer: withCompanyInfo(parsed.employer, company),
    counterpartyLabel: "Trabajador",
    counterparty: { documentType: parsed.employee.documentType, documentNumber: parsed.employee.documentNumber, name: parsed.employee.fullName },
    lines: [...parsed.earnings, ...parsed.deductions],
    subtotal: parsed.grossTotal,
    taxTotal: parsed.totalDeductions,
    total: netPay,
    qrPayload: buildQrPayload(doc.fullNumber, doc.issueDate, parsed.employer.nit, netPay, doc.cune),
    resolution: null,
  };
}

/** Lo que el usuario lleva escrito en «Factura electronica», antes de crearla. */
export interface ManualInvoicePreviewSource {
  items: Array<{ description: string; quantity: number; unitPrice: number; taxPercent: number }>;
  customer: { name: string; documentType?: string; documentNumber: string } | null;
  paymentForm: "CASH" | "CREDIT";
  paymentMethod?: "CASH" | "TRANSFER" | "CARD";
  dueDate?: Date;
  observation?: string;
}

/**
 * Vista previa (BORRADOR) de una factura de «Factura electronica» antes de crearla: mismos calculos
 * que CreateManualInvoiceUseCase y el mismo layout del PDF real, pero sin numero, CUFE ni QR (los
 * asigna la DIAN/Factus al emitir) y con marca de agua para que nadie la entregue como factura.
 */
export function mapManualPreviewToRideData(
  source: ManualInvoicePreviewSource,
  issuer: { nit: string; legalName: string },
  company: RideCompanyInfo,
  resolution: RideResolutionInfo | null,
  now: Date = new Date()
): RideDocumentData {
  let subtotal = 0;
  let taxTotal = 0;
  const lines: ExtractedLine[] = source.items.map((item) => {
    const lineSubtotal = round2(item.unitPrice * item.quantity);
    const taxAmount = calculateTax(lineSubtotal, item.taxPercent);
    subtotal = round2(subtotal + lineSubtotal);
    taxTotal = round2(taxTotal + taxAmount);
    return {
      description: item.description,
      quantity: String(item.quantity),
      unitPrice: money(item.unitPrice),
      taxPercent: money(item.taxPercent),
      taxAmount: money(taxAmount),
      total: money(lineSubtotal),
    };
  });
  const paymentLabel = manualPaymentLabel({
    paymentForm: source.paymentForm,
    paymentMethod: source.paymentForm === "CASH" ? (source.paymentMethod ?? null) : null,
    dueDate: source.paymentForm === "CREDIT" ? (source.dueDate ?? null) : null,
    observation: source.observation ?? null,
  });
  return {
    documentTypeLabel: "FACTURA ELECTRÓNICA DE VENTA",
    fullNumber: "Se asigna al crearla",
    uniqueCodeLabel: "",
    uniqueCode: "",
    issueDate: now,
    environment: "PRODUCCION",
    status: "PREVIEW",
    signed: false,
    issuer: withCompanyInfo(issuer, company),
    counterpartyLabel: "Adquirente",
    counterparty: source.customer ?? { name: "Consumidor final", documentNumber: "222222222222" },
    lines,
    subtotal: money(subtotal),
    taxTotal: money(taxTotal),
    total: money(round2(subtotal + taxTotal)),
    qrPayload: "",
    resolution,
    paymentLabel,
    ...(source.observation ? { observation: source.observation } : {}),
    watermark: "VISTA PREVIA - SIN VALIDEZ",
    footerNote: "Vista previa: todavía no es una factura. El número, el CUFE y el código QR se asignan al crearla y enviarla a la DIAN.",
  };
}
