import { describe, expect, it, vi } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import { buildUblInvoiceXml } from "../ubl-invoice-xml-builder";
import type { CompanyRecord, ICompanyReader } from "../../domain/company-reader.repository";
import type { IInvoiceEmailSender, InvoiceEmailMessage } from "../../domain/invoice-email-sender.port";
import type { IInvoiceNumberingResolutionRepository } from "../../domain/invoice-numbering-resolution.repository";
import type { GetElectronicInvoiceUseCase } from "./get-electronic-invoice.use-case";
import { normalizeEmailList, SendInvoiceEmailUseCase } from "./send-invoice-email.use-case";

const issueDate = new Date("2026-12-05T15:30:00.000Z");
const xmlContent = buildUblInvoiceXml({
  fullNumber: "SETP990000001",
  cufe: "a".repeat(96),
  issueDate,
  environment: "HABILITACION",
  issuer: { nit: "900438286", legalName: "TecniNacional S.A.S." },
  buyer: { documentType: "NIT", documentNumber: "901234567", name: "Constructora Andina" },
  subtotal: 100000,
  taxTotal: 19000,
  total: 119000,
  items: [{ description: "Instalacion electrica", quantity: 1, unitPrice: 100000, taxPercent: 19, taxAmount: 19000, total: 100000 }],
  withholdingTaxes: [],
});

class FakeAuditLogRepository implements IAuditLogRepository {
  entries: CreateAuditLogInput[] = [];
  async create(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    this.entries.push(input);
    return { id: `audit-${this.entries.length}`, metadata: input.metadata ?? null, createdAt: new Date(), ...input };
  }
  async list(): Promise<AuditLogEntry[]> {
    return [];
  }
}

class FakeSender implements IInvoiceEmailSender {
  sent: InvoiceEmailMessage[] = [];
  shouldFail = false;
  async send(message: InvoiceEmailMessage): Promise<void> {
    if (this.shouldFail) throw new Error("RESEND_API_KEY no esta configurado");
    this.sent.push(message);
  }
}

const company = { id: "company-1", legalName: "TecniNacional S.A.S.", nit: "900438286", email: "facturacion@tecninacional.co" } as CompanyRecord;

function setup(status = "ACCEPTED") {
  const sender = new FakeSender();
  const auditRepo = new FakeAuditLogRepository();
  const getInvoice = {
    execute: vi.fn().mockResolvedValue({
      id: "inv-1",
      fullNumber: "SETP990000001",
      cufe: "a".repeat(96),
      issueDate,
      status,
      createdAt: issueDate,
      xmlContent,
      signedXmlContent: "<signed/>",
      dianTrackingId: null,
      rejectionReason: null,
      providerNumber: null,
    }),
  } as unknown as GetElectronicInvoiceUseCase;
  const useCase = new SendInvoiceEmailUseCase(
    getInvoice,
    { findByIdOrThrow: async () => company } as unknown as ICompanyReader,
    { list: async () => [] } as unknown as IInvoiceNumberingResolutionRepository,
    sender,
    new AuditService(auditRepo),
    async () => Buffer.from("%PDF")
  );
  return { sender, auditRepo, useCase };
}

function withTenant<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run({ companyId: "company-1", branchId: null, userId: "user-1", roles: [], permissions: new Set() }, fn);
}

describe("normalizeEmailList", () => {
  it("trims, lowercases and removes duplicates", () => {
    expect(normalizeEmailList([" Pagaduria@Cliente.co ", "pagaduria@cliente.co", "", "contador@cliente.co"])).toEqual([
      "pagaduria@cliente.co",
      "contador@cliente.co",
    ]);
  });

  it("rejects something that is not an email", () => {
    expect(() => normalizeEmailList(["pagaduria@cliente"])).toThrow(/no valido/);
  });
});

describe("SendInvoiceEmailUseCase", () => {
  it("sends the PDF and the signed XML to every address, replying to the company", async () => {
    const { sender, auditRepo, useCase } = setup();

    const result = await withTenant(() =>
      useCase.execute({ invoice: { type: "manual", id: "mi-1" }, emails: ["pagaduria@cliente.co", "contador@cliente.co"] })
    );

    expect(result.sentTo).toEqual(["pagaduria@cliente.co", "contador@cliente.co"]);
    expect(sender.sent).toHaveLength(1);
    const message = sender.sent[0]!;
    expect(message.to).toEqual(["pagaduria@cliente.co", "contador@cliente.co"]);
    expect(message.replyTo).toBe("facturacion@tecninacional.co");
    expect(message.subject).toContain("TecniNacional S.A.S.");
    expect(message.attachments.map((a) => a.filename)).toEqual(["factura-SETP990000001.pdf", "factura-SETP990000001.xml"]);
    expect(message.attachments[1]!.content.toString("utf8")).toBe("<signed/>");
    expect(auditRepo.entries.map((e) => e.action)).toEqual(["ELECTRONIC_INVOICE_EMAILED"]);
  });

  it("refuses an invoice the DIAN has not accepted", async () => {
    const { sender, useCase } = setup("REJECTED");
    await expect(withTenant(() => useCase.execute({ invoice: { type: "manual", id: "mi-1" }, emails: ["a@b.co"] }))).rejects.toThrow(/aceptadas/);
    expect(sender.sent).toHaveLength(0);
  });

  it("audits and rethrows when the email service fails", async () => {
    const { sender, auditRepo, useCase } = setup();
    sender.shouldFail = true;
    await expect(withTenant(() => useCase.execute({ invoice: { type: "manual", id: "mi-1" }, emails: ["a@b.co"] }))).rejects.toThrow(/No se pudo enviar el correo/);
    expect(auditRepo.entries.map((e) => e.action)).toEqual(["ELECTRONIC_INVOICE_EMAIL_FAILED"]);
  });

  it("requires at least one address", async () => {
    const { useCase } = setup();
    await expect(withTenant(() => useCase.execute({ invoice: { type: "manual", id: "mi-1" }, emails: [" "] }))).rejects.toThrow(/al menos un correo/);
  });
});
