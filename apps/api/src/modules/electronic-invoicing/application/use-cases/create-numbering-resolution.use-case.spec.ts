import { describe, expect, it } from "vitest";
import type { AuditService } from "../../../audit/application/audit.service";
import type {
  CreateNumberingResolutionData,
  IInvoiceNumberingResolutionRepository,
  NumberingResolutionRecord,
} from "../../domain/invoice-numbering-resolution.repository";
import { computeNextInvoiceNumber } from "../numbering-claim";
import { CreateNumberingResolutionUseCase } from "./create-numbering-resolution.use-case";

/** Fake que imita la regla del repo Prisma: currentNumber = nextNumber - 1 (0 si arranca en rangeFrom). */
class FakeRepo implements Partial<IInvoiceNumberingResolutionRepository> {
  created: CreateNumberingResolutionData[] = [];
  async create(data: CreateNumberingResolutionData): Promise<NumberingResolutionRecord> {
    this.created.push(data);
    return {
      id: "r1",
      branchId: null,
      documentType: data.documentType ?? "FACTURA_VENTA",
      resolutionNumber: data.resolutionNumber,
      prefix: data.prefix,
      rangeFrom: data.rangeFrom,
      rangeTo: data.rangeTo,
      currentNumber: data.nextNumber && data.nextNumber > data.rangeFrom ? data.nextNumber - 1 : 0,
      validFrom: data.validFrom,
      validUntil: data.validUntil,
      isActive: true,
    };
  }
}

const audit = { record: async () => undefined } as unknown as AuditService;
const BASE = { resolutionNumber: "18764000000001", prefix: "TN", rangeFrom: 1, rangeTo: 1000, validFrom: new Date("2026-01-01"), validUntil: new Date("2027-01-01") };

describe("CreateNumberingResolutionUseCase", () => {
  it("con siguiente numero (resolucion ya usada en otro proveedor), la primera factura sigue desde ahi", async () => {
    const repo = new FakeRepo();
    const useCase = new CreateNumberingResolutionUseCase(repo as unknown as IInvoiceNumberingResolutionRepository, audit);
    const created = await useCase.execute({ ...BASE, nextNumber: 563 });
    expect(created.currentNumber).toBe(562);
    expect(computeNextInvoiceNumber(created).number).toBe(563);
  });

  it("sin siguiente numero arranca en rangeFrom", async () => {
    const useCase = new CreateNumberingResolutionUseCase(new FakeRepo() as unknown as IInvoiceNumberingResolutionRepository, audit);
    const created = await useCase.execute(BASE);
    expect(computeNextInvoiceNumber(created).number).toBe(1);
  });

  it("rechaza un siguiente numero fuera del rango o un rango invertido", async () => {
    const useCase = new CreateNumberingResolutionUseCase(new FakeRepo() as unknown as IInvoiceNumberingResolutionRepository, audit);
    await expect(useCase.execute({ ...BASE, nextNumber: 1001 })).rejects.toThrow(/dentro del rango/);
    await expect(useCase.execute({ ...BASE, rangeFrom: 10, rangeTo: 5 })).rejects.toThrow(/mayor o igual/);
  });
});
