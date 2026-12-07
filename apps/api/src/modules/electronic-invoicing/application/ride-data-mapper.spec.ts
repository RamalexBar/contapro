import { describe, expect, it } from "vitest";
import { buildUblInvoiceXml } from "./ubl-invoice-xml-builder";
import { buildUblNoteXml } from "./ubl-note-xml-builder";
import { buildUblSupportDocumentXml } from "./ubl-support-document-xml-builder";
import { buildDianPayrollXml } from "./dian-payroll-xml-builder";
import { mapInvoiceToRideData, mapManualPreviewToRideData, mapNoteToRideData, mapPayrollToRideData, mapSaleToReceiptData, mapSupportDocumentToRideData } from "./ride-data-mapper";
import type { RideCompanyInfo } from "./ride-data-mapper";
import type { ElectronicInvoiceWithXml } from "../domain/electronic-invoice.repository";
import type { ElectronicCreditNoteWithXml } from "../domain/electronic-credit-note.repository";
import type { ElectronicSupportDocumentWithXml } from "../domain/electronic-support-document.repository";
import type { ElectronicPayrollWithXml } from "../domain/electronic-payroll.repository";

const issueDate = new Date("2026-07-29T15:30:00.000Z");

const emptyCompany: RideCompanyInfo = {
  address: null,
  municipality: null,
  department: null,
  taxRegime: null,
  fiscalResponsibilities: null,
  phone: null,
  email: null,
};

const fullCompany: RideCompanyInfo = {
  address: "Cra 45 # 12-30",
  municipality: "Manizales",
  department: "Caldas",
  taxRegime: "Responsable de IVA",
  fiscalResponsibilities: "O-13 Gran contribuyente",
  phone: "3001234567",
  email: "facturacion@minimarket.co",
};

describe("mapInvoiceToRideData", () => {
  const xmlContent = buildUblInvoiceXml({
    fullNumber: "SETP990000001",
    cufe: "a".repeat(96),
    issueDate,
    environment: "HABILITACION",
    issuer: { nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." },
    buyer: { documentType: "CC", documentNumber: "1023456789", name: "Laura Gomez" },
    subtotal: 100000,
    taxTotal: 19000,
    total: 119000,
    items: [{ description: "Arroz 500g", quantity: 2, unitPrice: 5000, taxPercent: 19, taxAmount: 1900, total: 10000 }],
    withholdingTaxes: [],
  });
  const doc: ElectronicInvoiceWithXml = {
    id: "inv-1",
    providerNumber: null,
    saleId: "sale-1",
    manualInvoiceId: null,
    branchId: "branch-1",
    prefix: "SETP",
    number: 1,
    fullNumber: "SETP990000001",
    resolutionNumber: "18760000001",
    cufe: "a".repeat(96),
    issueDate,
    status: "PENDING_SUBMISSION",
    createdAt: issueDate,
    xmlContent,
    signedXmlContent: "<signed/>",
    dianTrackingId: null,
    rejectionReason: null,
  };

  it("extracts issuer, buyer, totals, and lines from the stored XML", () => {
    const ride = mapInvoiceToRideData(doc, emptyCompany, null);
    expect(ride.documentTypeLabel).toBe("FACTURA ELECTRÓNICA DE VENTA");
    expect(ride.uniqueCode).toBe("a".repeat(96));
    expect(ride.issuer).toEqual({ nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." });
    expect(ride.counterparty).toEqual({ documentType: "CC", documentNumber: "1023456789", name: "Laura Gomez" });
    expect(ride.subtotal).toBe("100000.00");
    expect(ride.taxTotal).toBe("19000.00");
    expect(ride.total).toBe("119000.00");
    expect(ride.environment).toBe("HABILITACION");
    expect(ride.signed).toBe(true);
    expect(ride.lines).toHaveLength(1);
    expect(ride.lines[0]).toMatchObject({ description: "Arroz 500g", total: "10000.00" });
    expect(ride.resolution).toBeNull();
  });

  it("marks signed as false when signedXmlContent is null", () => {
    const ride = mapInvoiceToRideData({ ...doc, signedXmlContent: null }, emptyCompany, null);
    expect(ride.signed).toBe(false);
  });

  it("merges the live company's compliance/display data into the issuer (nit/legalName still come from the signed XML)", () => {
    const ride = mapInvoiceToRideData(doc, fullCompany, null);
    expect(ride.issuer).toEqual({ nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S.", ...fullCompany });
  });
});

describe("mapNoteToRideData", () => {
  const xmlContent = buildUblNoteXml("CREDIT", {
    fullNumber: "NC1",
    cude: "b".repeat(96),
    referenceCufe: "a".repeat(96),
    issueDate,
    environment: "HABILITACION",
    issuer: { nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." },
    buyer: { documentType: "CC", documentNumber: "1023456789", name: "Laura Gomez" },
    amount: 26180,
    taxAmount: 4180,
    reason: "Devolucion de mercancia",
  });
  const doc: ElectronicCreditNoteWithXml = {
    id: "cn-1",
    providerRequest: null,
    creditNoteId: "note-1",
    branchId: "branch-1",
    prefix: "NC",
    number: 1,
    fullNumber: "NC1",
    cude: "b".repeat(96),
    issueDate,
    status: "GENERATED",
    createdAt: issueDate,
    xmlContent,
    signedXmlContent: null,
    dianTrackingId: null,
    rejectionReason: null,
  };

  it("synthesizes a single line from the note's reason", () => {
    const ride = mapNoteToRideData(doc, "CREDIT", emptyCompany, null);
    expect(ride.documentTypeLabel).toBe("NOTA CRÉDITO ELECTRÓNICA");
    expect(ride.uniqueCode).toBe("b".repeat(96));
    expect(ride.total).toBe("26180.00");
    expect(ride.lines).toEqual([{ description: "Devolucion de mercancia", total: "26180.00" }]);
  });
});

describe("mapSupportDocumentToRideData", () => {
  const xmlContent = buildUblSupportDocumentXml({
    fullNumber: "DS1",
    cuds: "c".repeat(96),
    issueDate,
    environment: "PRODUCCION",
    issuer: { nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." },
    supplier: { documentType: "CC", documentNumber: "80123456", name: "Vendedor Informal" },
    subtotal: 50000,
    taxTotal: 0,
    total: 50000,
  });
  const doc: ElectronicSupportDocumentWithXml = {
    id: "sd-1",
    providerRequest: null,
    purchaseId: "purchase-1",
    branchId: "branch-1",
    prefix: "DS",
    number: 1,
    fullNumber: "DS1",
    cuds: "c".repeat(96),
    issueDate,
    status: "GENERATED",
    createdAt: issueDate,
    xmlContent,
    signedXmlContent: null,
    dianTrackingId: null,
    rejectionReason: null,
  };

  it("inverts issuer/counterparty roles (company is issuer, supplier is the counterparty)", () => {
    const ride = mapSupportDocumentToRideData(doc, emptyCompany, null);
    expect(ride.issuer).toEqual({ nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." });
    expect(ride.counterpartyLabel).toBe("Proveedor");
    expect(ride.counterparty).toEqual({ documentType: "CC", documentNumber: "80123456", name: "Vendedor Informal" });
    expect(ride.environment).toBe("PRODUCCION");
  });

  it("has no itemized lines (the XML builder does not emit InvoiceLine yet)", () => {
    const ride = mapSupportDocumentToRideData(doc, emptyCompany, null);
    expect(ride.lines).toEqual([]);
  });
});

describe("mapPayrollToRideData", () => {
  const xmlContent = buildDianPayrollXml({
    fullNumber: "1",
    cune: "d".repeat(96),
    issueDate,
    periodStart: new Date("2026-10-01"),
    periodEnd: new Date("2026-10-31"),
    environment: "HABILITACION",
    employer: { nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S.", municipalityCode: null },
    employee: {
      documentType: "CC",
      documentNumber: "1023456789",
      firstName: "Laura",
      middleName: null,
      lastName: "Gomez",
      secondLastName: null,
      workerType: "01",
      workerSubtype: "00",
      contractTypeCode: "1",
      position: "Auxiliar de bodega",
      hireDate: new Date("2024-02-01"),
      salary: 1400000,
    },
    earnings: [
      { conceptCode: "SALARY", amount: 1400000 },
      { conceptCode: "TRANSPORT_ALLOWANCE", amount: 200000 },
    ],
    deductions: [
      { conceptCode: "HEALTH_EMPLOYEE", amount: 56000 },
      { conceptCode: "PENSION_EMPLOYEE", amount: 56000 },
    ],
    grossTotal: 1600000,
    totalDeductions: 112000,
    netPay: 1488000,
  });
  const doc: ElectronicPayrollWithXml = {
    id: "pr-1",
    providerRequest: null,
    employeeName: "Empleado",
    adjustmentNumber: null,
    adjustmentCune: null,
    adjustmentReason: null,
    adjustedAt: null,
    payrollDetailId: "detail-1",
    branchId: "branch-1",
    prefix: null,
    number: 1,
    fullNumber: "1",
    cune: "d".repeat(96),
    issueDate,
    status: "PENDING_SUBMISSION",
    createdAt: issueDate,
    xmlContent,
    signedXmlContent: "<signed/>",
    dianTrackingId: null,
    rejectionReason: null,
  };

  it("extracts employer/employee, earnings, and deductions (including RetencionFuente fixed at 0)", () => {
    const ride = mapPayrollToRideData(doc, emptyCompany);
    expect(ride.documentTypeLabel).toBe("NÓMINA ELECTRÓNICA (COMPROBANTE INDIVIDUAL)");
    expect(ride.issuer).toEqual({ nit: "900123456-7", legalName: "Minimarket La Esquina S.A.S." });
    expect(ride.counterparty).toEqual({ documentType: "CC", documentNumber: "1023456789", name: "Laura Gomez" });
    expect(ride.total).toBe("1488000.00");
    const descriptions = ride.lines.map((l) => l.description);
    expect(descriptions).toEqual(
      expect.arrayContaining(["Sueldo trabajado", "Auxilio de transporte", "Salud", "Fondo de pension", "Retencion en la fuente"])
    );
  });
});

describe("mapSaleToReceiptData", () => {
  const sale = {
    number: 7,
    createdAt: new Date("2026-10-12T15:00:00Z"),
    subtotal: 10000,
    discountTotal: 1000,
    taxTotal: 1710,
    total: 10710,
    items: [{ productName: "Gaseosa", quantity: 2, unitPrice: 5000, total: 10710 }],
    payments: [{ method: "CASH", amount: 10710 }],
    customer: null,
  };

  it("labels it as a sales receipt, not an invoice, with no QR or CUFE", () => {
    const data = mapSaleToReceiptData(sale, { nit: "900", legalName: "Tienda" }, fullCompany);

    expect(data).toMatchObject({ documentTypeLabel: "COMPROBANTE DE VENTA", fullNumber: "7", qrPayload: "", uniqueCode: "" });
    expect(data.footerNote).toMatch(/no es una factura electronica/);
    expect(data.issuer).toMatchObject({ nit: "900", legalName: "Tienda" });
  });

  it("uses consumidor final when there is no customer, and the net subtotal after discounts", () => {
    const data = mapSaleToReceiptData(sale, { nit: "900", legalName: "Tienda" }, fullCompany);

    expect(data.counterparty.name).toBe("Consumidor final");
    expect(data).toMatchObject({ subtotal: "9000.00", taxTotal: "1710.00", total: "10710.00" });
    expect(data.lines).toEqual([{ description: "Gaseosa", quantity: "2", unitPrice: "5000.00", total: "10710.00" }]);
  });
});

describe("mapManualPreviewToRideData", () => {
  it("computes the same totals as creating the invoice and marks it as a preview without number, CUFE or QR", () => {
    const data = mapManualPreviewToRideData(
      {
        items: [
          { description: "Mantenimiento", quantity: 2, unitPrice: 50_000, taxPercent: 19 },
          { description: "Repuesto", quantity: 1, unitPrice: 30_000, taxPercent: 0 },
        ],
        customer: { name: "Cliente SAS", documentType: "NIT", documentNumber: "900123456" },
        paymentForm: "CREDIT",
        dueDate: new Date("2026-12-31T00:00:00.000Z"),
        observation: "Orden 15",
      },
      { nit: "10019278", legalName: "Contapro" },
      emptyCompany,
      null,
      issueDate
    );

    expect(data.subtotal).toBe("130000.00");
    expect(data.taxTotal).toBe("19000.00");
    expect(data.total).toBe("149000.00");
    expect(data.lines[0]).toMatchObject({ description: "Mantenimiento", quantity: "2", taxAmount: "19000.00", total: "100000.00" });
    expect(data.paymentLabel).toBe("Crédito - vence 2026-12-31");
    expect(data.observation).toBe("Orden 15");
    expect(data.counterparty.name).toBe("Cliente SAS");
    expect(data.watermark).toContain("VISTA PREVIA");
    expect(data.qrPayload).toBe("");
    expect(data.uniqueCode).toBe("");
  });

  it("uses consumidor final when there is no customer", () => {
    const data = mapManualPreviewToRideData(
      { items: [{ description: "Servicio", quantity: 1, unitPrice: 10_000, taxPercent: 19 }], customer: null, paymentForm: "CASH", paymentMethod: "TRANSFER" },
      { nit: "10019278", legalName: "Contapro" },
      emptyCompany,
      null,
      issueDate
    );
    expect(data.counterparty).toEqual({ name: "Consumidor final", documentNumber: "222222222222" });
    expect(data.paymentLabel).toBe("Contado - Transferencia");
  });
});
