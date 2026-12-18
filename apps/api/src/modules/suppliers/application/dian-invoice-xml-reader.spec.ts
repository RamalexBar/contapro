import AdmZip from "adm-zip";
import { describe, expect, it } from "vitest";
import { readDianInvoiceXml, readDianInvoiceZip } from "./dian-invoice-xml-reader";

const NS =
  'xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"';

function line(id: number, desc: string, qty: number, total: number, percent: number | null, code?: string): string {
  const tax =
    percent == null
      ? ""
      : `<cac:TaxTotal><cbc:TaxAmount currencyID="COP">${(total * percent) / 100}</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="COP">${total}</cbc:TaxableAmount><cbc:TaxAmount currencyID="COP">${(total * percent) / 100}</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>${percent}</cbc:Percent><cac:TaxScheme><cbc:ID>01</cbc:ID><cbc:Name>IVA</cbc:Name></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>`;
  return `<cac:InvoiceLine><cbc:ID>${id}</cbc:ID><cbc:InvoicedQuantity unitCode="94">${qty}</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="COP">${total}</cbc:LineExtensionAmount>${tax}<cac:Item><cbc:Description>${desc}</cbc:Description>${code ? `<cac:StandardItemIdentification><cbc:ID schemeID="010">${code}</cbc:ID></cac:StandardItemIdentification>` : ""}</cac:Item><cac:Price><cbc:PriceAmount currencyID="COP">${total / qty}</cbc:PriceAmount><cbc:BaseQuantity unitCode="94">1</cbc:BaseQuantity></cac:Price></cac:InvoiceLine>`;
}

function invoiceXml(opts: { payable?: number; extraTax?: string; withholding?: boolean } = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Invoice ${NS}>
<cbc:UBLVersionID>UBL 2.1</cbc:UBLVersionID><cbc:ID>SETP990000123</cbc:ID><cbc:UUID schemeName="CUFE-SHA384">abc123cufe</cbc:UUID>
<cbc:IssueDate>2026-12-10</cbc:IssueDate><cbc:DueDate>2027-01-09</cbc:DueDate><cbc:DocumentCurrencyCode>COP</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cbc:AdditionalAccountID>1</cbc:AdditionalAccountID><cac:Party>
<cac:PartyName><cbc:Name>Ferreteria Central</cbc:Name></cac:PartyName>
<cac:PhysicalLocation><cac:Address><cbc:ID>66001</cbc:ID><cbc:CityName>Pereira</cbc:CityName><cac:AddressLine><cbc:Line>Cra 7 # 20-30</cbc:Line></cac:AddressLine></cac:Address></cac:PhysicalLocation>
<cac:PartyTaxScheme><cbc:RegistrationName>FERRETERIA CENTRAL S.A.S.</cbc:RegistrationName><cbc:CompanyID schemeAgencyID="195" schemeID="7" schemeName="31">900123456</cbc:CompanyID></cac:PartyTaxScheme>
<cac:Contact><cbc:Telephone>3001234567</cbc:Telephone><cbc:ElectronicMail>facturas@ferreteria.co</cbc:ElectronicMail></cac:Contact>
</cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyTaxScheme><cbc:RegistrationName>MI EMPRESA</cbc:RegistrationName><cbc:CompanyID schemeID="3" schemeName="31">901555444</cbc:CompanyID></cac:PartyTaxScheme></cac:Party></cac:AccountingCustomerParty>
<cac:TaxTotal><cbc:TaxAmount currencyID="COP">19000</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="COP">19000</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>19</cbc:Percent><cac:TaxScheme><cbc:ID>01</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
${opts.extraTax ?? ""}
${opts.withholding ? '<cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="COP">2500</cbc:TaxAmount></cac:WithholdingTaxTotal>' : ""}
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="COP">150000</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="COP">100000</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="COP">169000</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="COP">${opts.payable ?? 169000}</cbc:PayableAmount></cac:LegalMonetaryTotal>
${line(1, "Martillo 16 oz", 4, 100000, 19, "7701234567890")}${line(2, "Asesoria tecnica", 1, 50000, null)}
</Invoice>`;
}

function attached(inner: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><AttachedDocument xmlns="urn:oasis:names:specification:ubl:schema:xsd:AttachedDocument-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:ID>SETP990000123</cbc:ID>
<cac:Attachment><cac:ExternalReference><cbc:MimeCode>text/xml</cbc:MimeCode><cbc:Description><![CDATA[${inner}]]></cbc:Description></cac:ExternalReference></cac:Attachment>
<cac:ParentDocumentLineReference><cbc:LineID>1</cbc:LineID><cac:DocumentReference><cac:Attachment><cac:ExternalReference><cbc:Description><![CDATA[<ApplicationResponse/>]]></cbc:Description></cac:ExternalReference></cac:Attachment></cac:DocumentReference></cac:ParentDocumentLineReference>
</AttachedDocument>`;
}

describe("readDianInvoiceXml", () => {
  it("reads header, supplier, totals and lines from a plain Invoice", () => {
    const { extracted, supplier, buyerNit } = readDianInvoiceXml(invoiceXml());
    expect(extracted).toMatchObject({
      supplierName: "FERRETERIA CENTRAL S.A.S.",
      supplierNit: "900123456",
      invoiceNumber: "SETP990000123",
      issueDate: "2026-12-10",
      dueDate: "2027-01-09",
      cufe: "abc123cufe",
      subtotal: 150000,
      taxTotal: 19000,
      total: 169000,
      currency: "COP",
      source: "XML",
    });
    expect(extracted.warnings).toEqual([]);
    expect(supplier).toEqual({
      documentType: "NIT",
      checkDigit: "7",
      email: "facturas@ferreteria.co",
      phone: "3001234567",
      address: "Cra 7 # 20-30",
      municipalityCode: "66001",
    });
    expect(buyerNit).toBe("901555444");
    expect(extracted.items).toEqual([
      { description: "Martillo 16 oz", code: "7701234567890", quantity: 4, unitPrice: 25000, taxRate: 19, lineTotal: 100000 },
      { description: "Asesoria tecnica", code: null, quantity: 1, unitPrice: 50000, taxRate: 0, lineTotal: 50000 },
    ]);
  });

  it("unwraps the invoice inside the DIAN AttachedDocument", () => {
    const { extracted } = readDianInvoiceXml(attached(invoiceXml()));
    expect(extracted.invoiceNumber).toBe("SETP990000123");
    expect(extracted.items).toHaveLength(2);
  });

  it("warns when payable does not match subtotal + taxes, about INC and about withholdings", () => {
    const inc =
      '<cac:TaxTotal><cbc:TaxAmount currencyID="COP">8000</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxAmount currencyID="COP">8000</cbc:TaxAmount><cac:TaxCategory><cbc:Percent>8</cbc:Percent><cac:TaxScheme><cbc:ID>04</cbc:ID></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>';
    const { extracted } = readDianInvoiceXml(invoiceXml({ extraTax: inc, withholding: true, payable: 160000 }));
    expect(extracted.taxTotal).toBe(27000);
    expect(extracted.warnings.join(" ")).toMatch(/impoconsumo/);
    expect(extracted.warnings.join(" ")).toMatch(/no es subtotal \+ impuestos/);
    expect(extracted.warnings.join(" ")).toMatch(/retenciones/);
  });

  it("rejects credit notes, DIAN responses and non-XML with a clear message", () => {
    expect(() => readDianInvoiceXml(`<CreditNote ${NS.replace("Invoice-2", "CreditNote-2")}/>`)).toThrow(/nota crédito/);
    expect(() => readDianInvoiceXml("<ApplicationResponse/>")).toThrow(/respuesta de la DIAN/);
    expect(() => readDianInvoiceXml("esto no es xml")).toThrow(/XML válido/);
  });
});

describe("readDianInvoiceZip", () => {
  it("finds the invoice XML among the PDF and other files", () => {
    const zip = new AdmZip();
    zip.addFile("factura.pdf", Buffer.from("%PDF-1.4 fake"));
    zip.addFile("ad0900123456.xml", Buffer.from(attached(invoiceXml()), "utf8"));
    const { extracted } = readDianInvoiceZip(zip.toBuffer());
    expect(extracted.cufe).toBe("abc123cufe");
  });

  it("explains when the ZIP has no XML or is not a ZIP", () => {
    const zip = new AdmZip();
    zip.addFile("factura.pdf", Buffer.from("%PDF"));
    expect(() => readDianInvoiceZip(zip.toBuffer())).toThrow(/ningún XML/);
    expect(() => readDianInvoiceZip(Buffer.from("not a zip"))).toThrow(/ZIP/);
  });
});
