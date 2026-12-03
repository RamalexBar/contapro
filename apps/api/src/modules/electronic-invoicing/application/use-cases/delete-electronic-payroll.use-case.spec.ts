import { describe, expect, it, vi } from "vitest";

vi.mock("../../../../config/env", () => ({ env: { CREDENTIALS_ENCRYPTION_KEY: "k" } }));
vi.mock("../../../../shared/crypto/credential-cipher", () => ({ decryptCredential: () => "{creds}" }));

import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { CompanyRecord, ICompanyReader } from "../../domain/company-reader.repository";
import type { ElectronicPayrollWithXml, IElectronicPayrollRepository, PayrollDeletionData } from "../../domain/electronic-payroll.repository";
import type { IThirdPartyInvoicingClient, ThirdPartyDocumentResult, ThirdPartyPayrollDeletionInput } from "../../domain/third-party-invoicing-client";
import { DeleteElectronicPayrollUseCase } from "./delete-electronic-payroll.use-case";

class FakeAuditRepo implements IAuditLogRepository {
  entries: CreateAuditLogInput[] = [];
  async create(input: CreateAuditLogInput): Promise<AuditLogEntry> {
    this.entries.push(input);
    return { id: "a", metadata: input.metadata ?? null, createdAt: new Date(), ...input };
  }
  async list(): Promise<AuditLogEntry[]> {
    return [];
  }
}

const DOC: ElectronicPayrollWithXml = {
  id: "ep-1",
  payrollDetailId: "detail-1",
  branchId: "b",
  prefix: "NEF",
  number: 12,
  fullNumber: "NEF12",
  cune: "cune",
  issueDate: new Date(),
  status: "ACCEPTED",
  createdAt: new Date(),
  xmlContent: "",
  signedXmlContent: null,
  dianTrackingId: null,
  rejectionReason: null,
  providerRequest: null,
  employeeName: "Carlos Perez",
  adjustmentNumber: null,
  adjustmentCune: null,
  adjustmentReason: null,
  adjustedAt: null,
};

function setup(opts: { doc?: Partial<ElectronicPayrollWithXml>; provider?: string; result?: ThirdPartyDocumentResult } = {}) {
  const saved: PayrollDeletionData[] = [];
  const sent: ThirdPartyPayrollDeletionInput[] = [];
  const repo = {
    findByPayrollDetailId: async () => ({ ...DOC, ...opts.doc }),
    applyDeletion: async (_id: string, data: PayrollDeletionData) => void saved.push(data),
  } as unknown as IElectronicPayrollRepository;
  const company = { electronicInvoicingProvider: opts.provider ?? "FACTUS", factusCredentialsEncrypted: "enc" } as CompanyRecord;
  const companyReader = { findByIdOrThrow: async () => company } as unknown as ICompanyReader;
  const client = {
    submitPayrollDeletion: async (_c: string, input: ThirdPartyPayrollDeletionInput) => {
      sent.push(input);
      return opts.result ?? { status: "ACCEPTED", number: "NIAE1", uniqueCode: "cune-nota", signedXmlContent: "<xml/>", rawResponse: "{}" };
    },
  } as unknown as IThirdPartyInvoicingClient;
  const auditRepo = new FakeAuditRepo();
  const useCase = new DeleteElectronicPayrollUseCase(repo, companyReader, client, new AuditService(auditRepo));
  const run = (reason = "Emitida al empleado equivocado") =>
    tenantStorage.run({ companyId: "c", branchId: null, userId: "u", roles: [], permissions: new Set() }, () => useCase.execute("detail-1", reason));
  return { run, saved, sent, auditRepo };
}

describe("DeleteElectronicPayrollUseCase", () => {
  it("sends the payroll number to Factus and saves the accepted note", async () => {
    const { run, saved, sent, auditRepo } = setup();
    await expect(run()).resolves.toEqual({ payrollNumber: "NEF12", adjustmentNumber: "NIAE1", adjustmentCune: "cune-nota" });
    expect(sent[0].payrollNumber).toBe("NEF12");
    expect(sent[0].referenceCode).toMatch(/^NEF12-ELI-/);
    expect(saved[0]).toEqual(expect.objectContaining({ adjustmentNumber: "NIAE1", adjustmentCune: "cune-nota", adjustmentReason: "Emitida al empleado equivocado" }));
    expect(auditRepo.entries.map((e) => e.action)).toContain("ELECTRONIC_PAYROLL_DELETED");
  });

  it("refuses payrolls that are not accepted or already deleted", async () => {
    await expect(setup({ doc: { status: "REJECTED" } }).run()).rejects.toThrow(/aceptada/);
    await expect(setup({ doc: { adjustedAt: new Date(), adjustmentNumber: "NIAE1" } }).run()).rejects.toThrow(/ya fue eliminada/);
    await expect(setup({ provider: "DIRECT" }).run()).rejects.toThrow(/Factus/);
  });

  it("reports a Factus rejection without saving anything", async () => {
    const { run, saved } = setup({ result: { status: "REJECTED", number: "", uniqueCode: "", signedXmlContent: "", rejectionReason: "FAJ44b", rawResponse: "{}" } });
    await expect(run()).rejects.toThrow(/FAJ44b/);
    expect(saved).toHaveLength(0);
  });
});
