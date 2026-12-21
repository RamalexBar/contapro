import { describe, expect, it } from "vitest";
import {
  ReviewDianReceivedUseCase,
  nitDigits,
  normInvoiceNumber,
  parseAmount,
  parseDianDate,
  parseDianReceivedSheet,
} from "./review-dian-received.use-case";
import type { IDianReceivedStore, RegisteredExpenseRef, RegisteredPurchaseRef } from "../../domain/dian-received.store";

const HEADER = ["Tipo de documento", "CUFE/CUDE", "Folio", "Prefijo", "Divisa", "Fecha Emisión", "Fecha Recepción", "NIT Emisor", "Nombre Emisor", "NIT Receptor", "Nombre Receptor", "IVA", "Total", "Estado", "Grupo"];
const row = (o: Partial<Record<string, unknown>>) => [
  o.tipo ?? "Factura electrónica",
  o.cufe ?? "abc",
  o.folio ?? "100",
  o.prefijo ?? "FE",
  "COP",
  o.fecha ?? "05-12-2026",
  "05-12-2026",
  o.nit ?? "900123456",
  o.nombre ?? "Ferreteria SAS",
  o.receptor ?? "901555444",
  "TecniNacional",
  o.iva ?? 19000,
  o.total ?? 119000,
  "Aprobado",
  o.grupo ?? "Recibido",
];

class FakeStore implements IDianReceivedStore {
  constructor(
    private readonly p: RegisteredPurchaseRef[] = [],
    private readonly e: RegisteredExpenseRef[] = []
  ) {}
  companyNit = async () => "901555444-1";
  purchases = async () => this.p;
  expenses = async () => this.e;
  suppliers = async () => [{ id: "s1", name: "Ferreteria SAS", nit: "900123456-7" }];
}

const purchase = (o: Partial<RegisteredPurchaseRef>): RegisteredPurchaseRef => ({
  id: "p1",
  supplierNit: "900123456",
  supplierName: "Ferreteria SAS",
  invoiceNumber: "X",
  label: "X",
  cufe: null,
  total: 119000,
  date: new Date("2026-12-06"),
  ...o,
});

describe("parsers", () => {
  it("reads Colombian and plain amounts", () => {
    expect(parseAmount("1.234.567,89")).toBe(1234567.89);
    expect(parseAmount("1234567.89")).toBe(1234567.89);
    expect(parseAmount("$ 1,234,567")).toBe(1234567);
    expect(parseAmount("119.000")).toBe(119000);
    expect(parseAmount(5000)).toBe(5000);
  });
  it("reads DIAN dates and Excel serials", () => {
    expect(parseDianDate("05-12-2026")).toBe("2026-12-05");
    expect(parseDianDate("5/12/2026 10:31:00")).toBe("2026-12-05");
    expect(parseDianDate("2026-12-05")).toBe("2026-12-05");
    expect(parseDianDate(46361)).toBe("2026-12-05");
  });
  it("normalizes NITs and invoice numbers", () => {
    expect(nitDigits("900.123.456-7")).toBe("900123456");
    expect(normInvoiceNumber("FE-00100")).toBe("FE100");
  });
});

describe("parseDianReceivedSheet", () => {
  it("finds the header below title rows and skips emitted, foreign and non-invoice documents", () => {
    const sheet = [
      ["Documentos recibidos"],
      [],
      HEADER,
      row({}),
      row({ cufe: "nc1", tipo: "Nota crédito electrónica", total: 10000, iva: 0 }),
      row({ cufe: "ar1", tipo: "Application response" }),
      row({ cufe: "em1", grupo: "Emitido" }),
      row({ cufe: "ot1", receptor: "800999888" }),
      row({}), // CUFE repetido
    ];
    const { documents, warnings } = parseDianReceivedSheet(sheet, "901555444-1");
    expect(documents.map((d) => [d.cufe, d.kind, d.number])).toEqual([
      ["abc", "INVOICE", "FE100"],
      ["nc1", "CREDIT_NOTE", "FE100"],
    ]);
    expect(warnings).toHaveLength(3);
  });
  it("rejects a file without the DIAN columns", () => {
    expect(() => parseDianReceivedSheet([["Nombre", "Valor"]], null)).toThrow(/CUFE/);
  });
});

describe("ReviewDianReceivedUseCase", () => {
  const sheet = [
    HEADER,
    row({ cufe: "c1", folio: "100" }),
    row({ cufe: "c2", folio: "101" }),
    row({ cufe: "c3", folio: "102", total: 50000, iva: 0 }),
    row({ cufe: "c4", folio: "103", total: 77000, iva: 0 }),
    row({ cufe: "c5", folio: "104", nit: "800777666", nombre: "Nuevo SAS", total: 30000, iva: 0 }),
  ];

  it("marks caused by CUFE or number, possible by amount, and pending the rest", async () => {
    const store = new FakeStore(
      [
        purchase({ id: "a", cufe: "C1", invoiceNumber: "otro" }),
        purchase({ id: "b", invoiceNumber: "FE-101", label: "FC-1-300 (FE-101)" }),
        purchase({ id: "c", invoiceNumber: "Cajas menores", total: 50000 }),
      ],
      [{ id: "e1", payeeDocumentNumber: "900123456", payeeName: "Ferreteria", total: 77000, date: new Date("2026-12-04") }]
    );
    const review = await new ReviewDianReceivedUseCase(store).execute(sheet);
    const status = Object.fromEntries(review.rows.map((r) => [r.cufe, r.status]));
    expect(status).toEqual({ c1: "CAUSADA", c2: "CAUSADA", c3: "POSIBLE", c4: "POSIBLE", c5: "PENDIENTE" });
    expect(review.rows.find((r) => r.cufe === "c2")!.matchedLabel).toBe("Compra FC-1-300 (FE-101)");
    const pending = review.rows.find((r) => r.cufe === "c5")!;
    expect(pending.supplier).toBeNull();
    expect(review.rows.find((r) => r.cufe === "c1")!.supplier).toEqual({ id: "s1", name: "Ferreteria SAS" });
    expect(review.rows.find((r) => r.cufe === "c1")!.subtotal).toBe(100000);
    expect(review.summary).toEqual({ invoices: 5, caused: 2, possible: 2, pending: 1, pendingTotal: 30000, notes: 0 });
  });

  it("never matches the same purchase twice", async () => {
    const store = new FakeStore([purchase({ id: "only", invoiceNumber: "100" })]);
    const review = await new ReviewDianReceivedUseCase(store).execute([HEADER, row({ cufe: "x1", folio: "100" }), row({ cufe: "x2", folio: "100", prefijo: "FV" })]);
    expect(review.rows.map((r) => r.status)).toEqual(["CAUSADA", "PENDIENTE"]);
  });
});
