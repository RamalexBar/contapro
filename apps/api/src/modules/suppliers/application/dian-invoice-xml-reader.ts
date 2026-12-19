import AdmZip from "adm-zip";
import { DOMParser } from "@xmldom/xmldom";
import * as xpath from "xpath";
import { ValidationError } from "../../../shared/errors/app-error";
import type { ExtractedInvoiceLine, ExtractedPurchaseInvoice } from "../domain/invoice-extraction.port";

/**
 * Lee la factura electronica de un proveedor desde su XML DIAN (UBL 2.1) o desde el ZIP que llega
 * al correo (PDF + XML), sin IA: los datos salen exactos del documento firmado -- NIT, numero, CUFE,
 * fechas, lineas, IVA. Es el equivalente a "Importa una compra desde XML o ZIP" de Siigo. Igual que
 * la lectura con IA, solo arma un borrador: la compra la sigue creando el usuario con POST /purchases.
 *
 * Acepta el AttachedDocument (contenedor que exige la DIAN, con la factura dentro de un CDATA) o la
 * Invoice suelta. Las notas credito/debito y los eventos (ApplicationResponse) se rechazan con un
 * mensaje claro. Mismo criterio `local-name()` (agnostico de namespace) que xml-document-extractor.ts.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;

/** Tope por archivo dentro del ZIP: una factura con cientos de lineas pesa pocos cientos de KB. */
const MAX_XML_BYTES = 8_000_000;

export interface DianSupplierDetails {
  /** "NIT" si schemeName=31, "CC" si 13, "CE" si 22; null si viene otro codigo. */
  documentType: "NIT" | "CC" | "CE" | null;
  /** Digito de verificacion (schemeID del CompanyID cuando es NIT). */
  checkDigit: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  /** Codigo DANE del municipio (5 digitos), tal como lo trae cac:Address/cbc:ID. */
  municipalityCode: string | null;
}

export interface DianInvoiceReadResult {
  extracted: ExtractedPurchaseInvoice;
  supplier: DianSupplierDetails;
  /** NIT del comprador (sin DV): para avisar si la factura no esta a nombre de la empresa. */
  buyerNit: string | null;
}

const DOCUMENT_TYPE_BY_SCHEME: Record<string, DianSupplierDetails["documentType"]> = { "31": "NIT", "13": "CC", "22": "CE" };

function select(path: string, node: AnyNode): AnyNode[] {
  return node ? (xpath.select(path, node) as AnyNode[]) : [];
}

function first(path: string, node: AnyNode): AnyNode {
  return node ? ((xpath.select1(path, node) as AnyNode) ?? null) : null;
}

/** Hijo(s) directo(s) por nombre local: `child(n, "A", "B")` = ./A/B. */
function childPath(...names: string[]): string {
  return names.map((n) => `*[local-name()='${n}']`).join("/");
}

function text(node: AnyNode, ...names: string[]): string | null {
  const found = first(`./${childPath(...names)}`, node);
  const value = found?.textContent?.trim();
  return value ? value : null;
}

function num(node: AnyNode, ...names: string[]): number | null {
  const raw = text(node, ...names);
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Algunos programas (Siigo) escapan dos veces el texto: "&amp;quot;" llega como "&quot;". */
function decodeLeftoverEntities(value: string): string {
  return value.replace(/&quot;?/g, '"').replace(/&apos;?/g, "'").replace(/&amp;/g, "&");
}

function parseXml(xml: string): AnyNode {
  let failed = false;
  let root: AnyNode = null;
  try {
    const doc = new DOMParser({
      onError: (level: string) => {
        if (level !== "warning") failed = true;
      },
    }).parseFromString(xml, "text/xml");
    root = doc?.documentElement;
  } catch {
    failed = true;
  }
  if (failed || !root) throw new ValidationError("El archivo no es un XML válido de factura electrónica.");
  return root;
}

/** Saca la Invoice del AttachedDocument (cac:Attachment/cac:ExternalReference/cbc:Description). */
function invoiceRoot(xml: string): AnyNode {
  const root = parseXml(xml.replace(/^﻿/, ""));
  const kind = root.localName as string;
  if (kind === "Invoice") return root;
  if (kind === "AttachedDocument") {
    const embedded = text(root, "Attachment", "ExternalReference", "Description");
    if (!embedded) throw new ValidationError("El XML no trae la factura adentro (AttachedDocument sin documento).");
    return invoiceRoot(embedded);
  }
  if (kind === "CreditNote" || kind === "DebitNote") {
    throw new ValidationError("Este XML es una nota crédito/débito, no una factura. Por ahora solo se importan facturas de compra.");
  }
  if (kind === "ApplicationResponse") {
    throw new ValidationError("Este XML es la respuesta de la DIAN (ApplicationResponse), no la factura. Suba el XML de la factura o el ZIP completo.");
  }
  throw new ValidationError(`El XML no es una factura electrónica (documento "${kind}").`);
}

function readSupplier(invoice: AnyNode): { name: string | null; nit: string | null; details: DianSupplierDetails } {
  const party = first(`./${childPath("AccountingSupplierParty", "Party")}`, invoice);
  const taxScheme = first(`./${childPath("PartyTaxScheme")}`, party);
  const companyId = first(`./${childPath("CompanyID")}`, taxScheme) ?? first(`./${childPath("PartyLegalEntity", "CompanyID")}`, party);
  const schemeName = companyId?.getAttribute?.("schemeName") ?? "";
  const documentType = DOCUMENT_TYPE_BY_SCHEME[schemeName] ?? null;
  const name =
    text(taxScheme, "RegistrationName") ?? text(party, "PartyLegalEntity", "RegistrationName") ?? text(party, "PartyName", "Name");
  const address = first(`./${childPath("PhysicalLocation", "Address")}`, party) ?? first(`./${childPath("RegistrationAddress")}`, taxScheme);
  return {
    name,
    nit: companyId?.textContent?.trim() || null,
    details: {
      documentType,
      checkDigit: documentType === "NIT" ? companyId?.getAttribute?.("schemeID") || null : null,
      email: text(party, "Contact", "ElectronicMail"),
      phone: text(party, "Contact", "Telephone"),
      address: text(address, "AddressLine", "Line"),
      municipalityCode: text(address, "ID"),
    },
  };
}

/** Porcentaje del IVA (TaxScheme 01) de un nodo con TaxTotal hijo; 0 si no lleva IVA. */
function vatPercent(node: AnyNode): number | null {
  for (const subtotal of select(`./${childPath("TaxTotal", "TaxSubtotal")}`, node)) {
    if (text(subtotal, "TaxCategory", "TaxScheme", "ID") === "01") return num(subtotal, "TaxCategory", "Percent");
  }
  return select(`./${childPath("TaxTotal")}`, node).length === 0 ? 0 : null;
}

function readLines(invoice: AnyNode): ExtractedInvoiceLine[] {
  return select(`./${childPath("InvoiceLine")}`, invoice).map((line) => {
    const quantity = num(line, "InvoicedQuantity");
    const lineTotal = num(line, "LineExtensionAmount");
    const code =
      text(line, "Item", "StandardItemIdentification", "ID") ?? text(line, "Item", "SellersItemIdentification", "ID");
    return {
      description: decodeLeftoverEntities(text(line, "Item", "Description") ?? text(line, "Note") ?? "(sin descripción)"),
      code,
      quantity,
      // Valor unitario ya con el descuento del renglon: total del renglon / cantidad.
      unitPrice: quantity && lineTotal != null ? round2(lineTotal / quantity) : num(line, "Price", "PriceAmount"),
      taxRate: vatPercent(line),
      lineTotal,
    };
  });
}

export function readDianInvoiceXml(xml: string): DianInvoiceReadResult {
  const invoice = invoiceRoot(xml);
  const warnings: string[] = [];

  const supplier = readSupplier(invoice);
  const monetary = first(`./${childPath("LegalMonetaryTotal")}`, invoice);
  const subtotal = num(monetary, "LineExtensionAmount");
  const total = num(monetary, "PayableAmount");

  // Impuestos de cabecera: IVA (01), INC (04), etc. Las retenciones van aparte (WithholdingTaxTotal).
  let taxTotal = 0;
  let consumptionTax = 0;
  for (const tax of select(`./${childPath("TaxTotal")}`, invoice)) {
    const amount = num(tax, "TaxAmount") ?? 0;
    taxTotal += amount;
    if (text(tax, "TaxSubtotal", "TaxCategory", "TaxScheme", "ID") === "04") consumptionTax += amount;
  }
  taxTotal = round2(taxTotal);

  if (consumptionTax > 0) {
    warnings.push(
      `La factura trae impoconsumo (INC) por ${consumptionTax.toLocaleString("es-CO")}: no es descontable, revise si debe sumarlo al costo en vez de dejarlo como IVA.`
    );
  }
  const discounts = num(monetary, "AllowanceTotalAmount") ?? 0;
  const charges = num(monetary, "ChargeTotalAmount") ?? 0;
  if (subtotal != null && total != null && Math.abs(subtotal + taxTotal - total) > 1) {
    const parts = [discounts > 0 ? `descuentos globales por ${discounts.toLocaleString("es-CO")}` : "", charges > 0 ? `cargos por ${charges.toLocaleString("es-CO")}` : ""]
      .filter(Boolean)
      .join(" y ");
    warnings.push(
      `El total a pagar de la factura (${total.toLocaleString("es-CO")}) no es subtotal + impuestos (${round2(subtotal + taxTotal).toLocaleString("es-CO")})${parts ? `: trae ${parts}` : ""}. Revise el subtotal antes de registrar.`
    );
  }
  if (select(`./${childPath("WithholdingTaxTotal")}`, invoice).length > 0) {
    warnings.push("La factura informa retenciones: Contapro las calcula al registrar la compra según los conceptos de retención; verifique que coincidan.");
  }

  const items = readLines(invoice);
  const number = text(invoice, "ID");
  const dueDate = text(invoice, "DueDate") ?? text(invoice, "PaymentMeans", "PaymentDueDate");
  const buyerId = first(`./${childPath("AccountingCustomerParty", "Party", "PartyTaxScheme", "CompanyID")}`, invoice);

  return {
    extracted: {
      supplierName: supplier.name,
      supplierNit: supplier.nit,
      // cbc:ID ya incluye el prefijo ("FE123"); se deja tal cual lo emitio el proveedor.
      invoiceNumber: number,
      issueDate: text(invoice, "IssueDate"),
      subtotal,
      taxTotal,
      total,
      currency: text(invoice, "DocumentCurrencyCode") ?? "COP",
      items,
      warnings,
      cufe: text(invoice, "UUID"),
      dueDate,
      source: "XML",
    },
    supplier: supplier.details,
    buyerNit: buyerId?.textContent?.trim() || null,
  };
}

/** Del ZIP que manda el proveedor (PDF + XML), el primer XML que sea factura. */
export function readDianInvoiceZip(zipBytes: Buffer): DianInvoiceReadResult {
  let entries: AdmZip.IZipEntry[];
  try {
    entries = new AdmZip(zipBytes).getEntries();
  } catch {
    throw new ValidationError("No se pudo abrir el ZIP. Verifique que sea el archivo que envió el proveedor.");
  }
  const xmlEntries = entries.filter((e) => !e.isDirectory && /\.xml$/i.test(e.entryName));
  if (xmlEntries.length === 0) throw new ValidationError("El ZIP no trae ningún XML de factura electrónica.");

  let lastError: unknown = null;
  for (const entry of xmlEntries) {
    if (entry.header.size > MAX_XML_BYTES) continue;
    try {
      return readDianInvoiceXml(entry.getData().toString("utf8"));
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new ValidationError("El XML del ZIP es demasiado grande para leerlo.");
}
