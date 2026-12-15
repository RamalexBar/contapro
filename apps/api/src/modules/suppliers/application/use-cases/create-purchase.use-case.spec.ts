import { describe, expect, it, vi } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import { AuditService } from "../../../audit/application/audit.service";
import type { AuditLogEntry, CreateAuditLogInput, IAuditLogRepository } from "../../../audit/domain/audit-log.repository";
import type { PostPurchaseJournalEntryUseCase, PurchaseJournalEntryInput } from "../../../accounting/application/use-cases/post-purchase-journal-entry.use-case";
import type { GenerateElectronicSupportDocumentUseCase } from "../../../electronic-invoicing/application/use-cases/generate-electronic-support-document.use-case";
import type { IWithholdingConceptRepository, WithholdingConceptRecord } from "../../../accounting/domain/withholding-concept.repository";
import type { IFinancialPeriodRepository } from "../../../accounting/domain/financial-period.repository";
import type { ISupplierRepository, SupplierRecord } from "../../domain/supplier.repository";
import type { ComputedPurchaseWithholding, IPurchaseRepository, PurchaseRecord } from "../../domain/purchase.repository";
import type { IProductRepository } from "../../../inventory/product/domain/product.repository";
import type { Product } from "../../../inventory/product/domain/product.entity";
import type { CreateProductUseCase } from "../../../inventory/product/application/use-cases/create-product.use-case";
import type { ReceiveGoodsUseCase } from "./receive-goods.use-case";
import { CreatePurchaseUseCase, type CreatePurchaseInput } from "./create-purchase.use-case";

const SUPPLIER: SupplierRecord = {
  id: "supplier-1",
  name: "Distribuidora XYZ",
  nit: "900123456",
  contactName: null,
  phone: null,
  email: null,
  address: null,
  isActive: true,
  isObligatedToInvoice: true,
  incomeTaxDeclarant: true,
  simpleTaxRegime: false,
  selfWithholder: false,
  largeTaxpayer: false,
  documentType: "NIT",
  municipalityCode: null,
};

class FakeSupplierRepository implements Partial<ISupplierRepository> {
  constructor(private readonly supplier: SupplierRecord = SUPPLIER) {}
  async findByIdOrThrow(id: string): Promise<SupplierRecord> {
    if (id !== SUPPLIER.id) throw new Error("not found");
    return this.supplier;
  }
}

const RETEICA_CONCEPT: WithholdingConceptRecord = {
  id: "concept-reteica",
  code: "ICA-GENERAL",
  name: "ICA",
  type: "RETEICA",
  ratePercent: 1,
  isActive: true,
  dianConceptCode: null,
  minBaseUvt: 0,
  nonDeclarantRatePercent: null,
};

class FakeWithholdingConceptRepository implements Partial<IWithholdingConceptRepository> {
  constructor(private readonly concepts: WithholdingConceptRecord[] = [RETEICA_CONCEPT]) {}
  async findByIdOrThrow(id: string): Promise<WithholdingConceptRecord> {
    const concept = this.concepts.find((c) => c.id === id);
    if (!concept) throw new Error("not found");
    return concept;
  }
}

class FakePurchaseRepository implements Partial<IPurchaseRepository> {
  created: Array<{ retentionTotal: number; withholdings: ComputedPurchaseWithholding[]; currency: string; exchangeRate: number }> = [];
  async create(data: {
    branchId: string;
    supplierId: string;
    invoiceNumber: string;
    subtotal: number;
    taxTotal: number;
    total: number;
    dueDate: Date;
    retentionTotal: number;
    withholdings: ComputedPurchaseWithholding[];
    currency: string;
    exchangeRate: number;
  }): Promise<PurchaseRecord> {
    this.created.push({ retentionTotal: data.retentionTotal, withholdings: data.withholdings, currency: data.currency, exchangeRate: data.exchangeRate });
    return {
      id: "purchase-1",
      branchId: data.branchId,
      supplierId: data.supplierId,
      invoiceNumber: data.invoiceNumber,
      subtotal: data.subtotal,
      taxTotal: data.taxTotal,
      total: data.total,
      retentionTotal: data.retentionTotal,
      withholdings: data.withholdings,
      status: "REGISTERED",
      createdAt: new Date("2026-08-05"),
      accountPayableId: "ap-1",
      dueDate: data.dueDate,
      journalEntryId: null,
      currency: data.currency,
      exchangeRate: data.exchangeRate,
      foreignTotal: data.currency === "COP" ? null : data.total / data.exchangeRate,
    };
  }
  async setJournalEntryId(): Promise<void> {
    return;
  }
}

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

function withTenantContext<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run(
    { companyId: "company-1", branchId: null, userId: "user-1", roles: [], permissions: new Set() },
    fn
  );
}

class FakeProductRepository {
  constructor(
    private readonly existing: { id: string; sku: string; barcodes: string[] }[] = [{ id: "product-1", sku: "PROD-0001", barcodes: ["7700001"] }]
  ) {}
  async listTakenIdentifiers() {
    return { skus: this.existing.map((p) => p.sku), barcodes: this.existing.flatMap((p) => p.barcodes) };
  }
  async findById(id: string) {
    return this.existing.some((p) => p.id === id) ? ({ id } as unknown as Product) : null;
  }
}

function makeUseCase(concepts?: WithholdingConceptRecord[], opts: { supplier?: SupplierRecord; uvt?: number; agent?: boolean; closedPeriod?: { year: number; month: number } } = {}) {
  const purchaseRepo = new FakePurchaseRepository();
  let createdCount = 0;
  const createProduct = {
    execute: vi.fn(async () => ({ id: `new-product-${++createdCount}` }) as unknown as Product),
  };
  const receiveGoods = { execute: vi.fn(async () => ({ id: "receipt-1" })) };
  const postPurchaseJournalEntry = { execute: vi.fn().mockResolvedValue(null) } as unknown as PostPurchaseJournalEntryUseCase & {
    execute: (input: PurchaseJournalEntryInput) => Promise<null>;
  };
  const generateElectronicSupportDocument = {
    execute: vi.fn().mockResolvedValue(undefined),
  } as unknown as GenerateElectronicSupportDocumentUseCase;
  const auditRepo = new FakeAuditLogRepository();

  const useCase = new CreatePurchaseUseCase(
    purchaseRepo as unknown as IPurchaseRepository,
    new FakeSupplierRepository(opts.supplier) as unknown as ISupplierRepository,
    new FakeWithholdingConceptRepository(concepts) as unknown as IWithholdingConceptRepository,
    postPurchaseJournalEntry,
    generateElectronicSupportDocument,
    new AuditService(auditRepo),
    {
      productRepo: new FakeProductRepository() as unknown as IProductRepository,
      createProduct: createProduct as unknown as CreateProductUseCase,
      receiveGoods: receiveGoods as unknown as ReceiveGoodsUseCase,
    },
    opts.uvt || opts.agent !== undefined ? { uvtForYear: async () => opts.uvt ?? null, isWithholdingAgent: async () => opts.agent ?? true } : null,
    {
      findClosed: async (year: number, month: number) =>
        opts.closedPeriod && opts.closedPeriod.year === year && opts.closedPeriod.month === month ? opts.closedPeriod : null,
    } as unknown as IFinancialPeriodRepository
  );

  return { useCase, purchaseRepo, postPurchaseJournalEntry, createProduct, receiveGoods, generateElectronicSupportDocument };
}

const BASE_INPUT: CreatePurchaseInput = {
  branchId: "branch-1",
  supplierId: SUPPLIER.id,
  invoiceNumber: "F-1",
  subtotal: 100_000,
  taxTotal: 19_000,
  total: 119_000,
  dueDate: new Date("2026-09-05"),
  withholdings: [],
  currency: "COP",
  exchangeRate: 1,
};

describe("CreatePurchaseUseCase — retenciones", () => {
  it("registers a purchase with no withholdings unaffected", async () => {
    const { useCase, purchaseRepo } = makeUseCase();

    await withTenantContext(() => useCase.execute(BASE_INPUT));

    expect(purchaseRepo.created[0].retentionTotal).toBe(0);
    expect(purchaseRepo.created[0].withholdings).toEqual([]);
  });

  it("computes the retained amount and passes it through to the AccountPayable creation and the journal entry", async () => {
    const { useCase, purchaseRepo, postPurchaseJournalEntry } = makeUseCase();

    const purchase = await withTenantContext(() =>
      useCase.execute({ ...BASE_INPUT, withholdings: [{ withholdingConceptId: RETEICA_CONCEPT.id, base: 100_000 }] })
    );

    expect(purchase.retentionTotal).toBe(1_000);
    expect(purchaseRepo.created[0]).toMatchObject({
      retentionTotal: 1_000,
      withholdings: [{ withholdingConceptId: RETEICA_CONCEPT.id, type: "RETEICA", base: 100_000, ratePercent: 1, amount: 1_000 }],
    });
    expect(postPurchaseJournalEntry.execute).toHaveBeenCalledWith(
      expect.objectContaining({ retentionTotal: 1_000, withholdingsByType: { RETEFUENTE: 0, RETEICA: 1_000, RETEIVA: 0 } })
    );
  });

  it("rejects an inactive withholding concept", async () => {
    const { useCase } = makeUseCase([{ ...RETEICA_CONCEPT, isActive: false }]);

    await expect(
      withTenantContext(() =>
        useCase.execute({ ...BASE_INPUT, withholdings: [{ withholdingConceptId: RETEICA_CONCEPT.id, base: 100_000 }] })
      )
    ).rejects.toThrow(/inactivo/);
  });

  it("rejects a retention base greater than the purchase's subtotal", async () => {
    const { useCase } = makeUseCase();

    await expect(
      withTenantContext(() =>
        useCase.execute({ ...BASE_INPUT, withholdings: [{ withholdingConceptId: RETEICA_CONCEPT.id, base: 500_000 }] })
      )
    ).rejects.toThrow(/no puede superar el subtotal/);
  });

  it("rejects when subtotal + taxTotal doesn't match total, before touching retention logic", async () => {
    const { useCase } = makeUseCase();

    await expect(withTenantContext(() => useCase.execute({ ...BASE_INPUT, total: 999_999 }))).rejects.toThrow(
      /no coincide con subtotal/
    );
  });
});

describe("CreatePurchaseUseCase — multi-moneda informativa (item 33 de docs/ALCANCE.md)", () => {
  it("defaults to COP/1 and computes the exact same COP totals as before this feature existed", async () => {
    const { useCase, purchaseRepo } = makeUseCase();

    const purchase = await withTenantContext(() => useCase.execute(BASE_INPUT));

    expect(purchase.currency).toBe("COP");
    expect(purchase.exchangeRate).toBe(1);
    expect(purchase.foreignTotal).toBeNull();
    expect(purchaseRepo.created[0].currency).toBe("COP");
    expect(purchaseRepo.created[0].exchangeRate).toBe(1);
    expect(purchase.total).toBe(119_000);
  });

  it("passes a non-COP currency/exchangeRate through to the repo without altering the COP totals", async () => {
    const { useCase, purchaseRepo } = makeUseCase();

    const purchase = await withTenantContext(() =>
      useCase.execute({ ...BASE_INPUT, currency: "USD", exchangeRate: 4200 })
    );

    expect(purchaseRepo.created[0].currency).toBe("USD");
    expect(purchaseRepo.created[0].exchangeRate).toBe(4200);
    expect(purchase.total).toBe(119_000);
  });
});

describe("CreatePurchaseUseCase — productos al inventario", () => {
  it("does not touch inventory when the purchase has no items", async () => {
    const { useCase, receiveGoods, createProduct } = makeUseCase();

    const result = await withTenantContext(() => useCase.execute(BASE_INPUT));

    expect(result.goodsReceiptId).toBeNull();
    expect(receiveGoods.execute).not.toHaveBeenCalled();
    expect(createProduct.execute).not.toHaveBeenCalled();
  });

  it("creates the new products and receives every line linked to the purchase", async () => {
    const { useCase, receiveGoods, createProduct } = makeUseCase();

    const result = await withTenantContext(() =>
      useCase.execute({
        ...BASE_INPUT,
        items: [
          { productId: "product-1", quantity: 10, unitCost: 6_000 },
          { newProduct: { name: "Galletas surtidas", salePrice: 5_000, taxRate: 19 }, quantity: 20, unitCost: 2_000 },
        ],
      })
    );

    expect(createProduct.execute).toHaveBeenCalledTimes(1);
    expect(createProduct.execute).toHaveBeenCalledWith(
      expect.objectContaining({ sku: "PROD-0002", name: "Galletas surtidas", currentPrice: 5_000, currentCost: 2_000, initialStock: 0 }),
      "branch-1"
    );
    expect(receiveGoods.execute).toHaveBeenCalledWith({
      branchId: "branch-1",
      supplierId: SUPPLIER.id,
      purchaseId: "purchase-1",
      items: [
        { productId: "product-1", quantity: 10, unitCost: 6_000 },
        { productId: "new-product-1", quantity: 20, unitCost: 2_000 },
      ],
    });
    expect(result).toMatchObject({ goodsReceiptId: "receipt-1", createdProductIds: ["new-product-1"] });
  });

  it("accepts a rounding difference of up to one peso per line", async () => {
    const { useCase, receiveGoods } = makeUseCase();

    await withTenantContext(() =>
      useCase.execute({
        ...BASE_INPUT,
        subtotal: 1_000,
        taxTotal: 190,
        total: 1_190,
        items: [{ productId: "product-1", quantity: 3, unitCost: 333.33 }],
      })
    );

    expect(receiveGoods.execute).toHaveBeenCalled();
  });

  it("rejects lines that don't add up to the invoice subtotal, before creating anything", async () => {
    const { useCase, purchaseRepo, createProduct } = makeUseCase();

    await expect(
      withTenantContext(() =>
        useCase.execute({
          ...BASE_INPUT,
          items: [{ newProduct: { name: "Nuevo", salePrice: 1_000 }, quantity: 2, unitCost: 10_000 }],
        })
      )
    ).rejects.toThrow(/suman 20000 y el subtotal de la factura es 100000/);
    expect(createProduct.execute).not.toHaveBeenCalled();
    expect(purchaseRepo.created).toHaveLength(0);
  });

  it("rejects a new product whose barcode already belongs to another product", async () => {
    const { useCase, createProduct } = makeUseCase();

    await expect(
      withTenantContext(() =>
        useCase.execute({
          ...BASE_INPUT,
          items: [{ newProduct: { name: "Repetido", salePrice: 1_000, barcode: "7700001" }, quantity: 1, unitCost: 100_000 }],
        })
      )
    ).rejects.toThrow(/ya es de otro producto/);
    expect(createProduct.execute).not.toHaveBeenCalled();
  });

  it("rejects an unknown product id", async () => {
    const { useCase } = makeUseCase();

    await expect(
      withTenantContext(() => useCase.execute({ ...BASE_INPUT, items: [{ productId: "nope", quantity: 1, unitCost: 100_000 }] }))
    ).rejects.toThrow(/Renglon 1: el producto elegido no existe/);
  });

  it("rejects items on a service purchase posted to an expense account", async () => {
    const { useCase } = makeUseCase();

    await expect(
      withTenantContext(() =>
        useCase.execute({
          ...BASE_INPUT,
          destinationAccount: { code: "5135", name: "Servicios" },
          items: [{ productId: "product-1", quantity: 1, unitCost: 100_000 }],
        })
      )
    ).rejects.toThrow(/servicios/);
  });

  it("skips withholdings below the minimum base and uses the non-declarant rate (Decreto 572 de 2025)", async () => {
    const services: WithholdingConceptRecord = {
      ...RETEICA_CONCEPT,
      id: "concept-services",
      code: "RF-SERVICIOS",
      type: "RETEFUENTE",
      ratePercent: 4,
      minBaseUvt: 2,
      nonDeclarantRatePercent: 6,
    };
    const purchasesConcept: WithholdingConceptRecord = { ...services, id: "concept-purchases", code: "RF-COMPRAS", ratePercent: 2.5, minBaseUvt: 10, nonDeclarantRatePercent: 3.5 };
    const { useCase, purchaseRepo } = makeUseCase([services, purchasesConcept], { supplier: { ...SUPPLIER, incomeTaxDeclarant: false }, uvt: 52_374 });

    const result = await withTenantContext(() =>
      useCase.execute({
        ...BASE_INPUT,
        withholdings: [
          { withholdingConceptId: services.id, base: 100_000 }, // 100.000 < 2 UVT (104.748)
          { withholdingConceptId: purchasesConcept.id, base: 100_000 }, // < 10 UVT
        ],
      })
    );

    expect(result.skippedWithholdings).toHaveLength(2);
    expect(result.retentionTotal ?? 0).toBe(0);

    const { useCase: second, purchaseRepo: repo2 } = makeUseCase([services], { supplier: { ...SUPPLIER, incomeTaxDeclarant: false }, uvt: 52_374 });
    await withTenantContext(() =>
      second.execute({ ...BASE_INPUT, subtotal: 300_000, taxTotal: 0, total: 300_000, withholdings: [{ withholdingConceptId: services.id, base: 300_000 }] })
    );
    expect(repo2.created[0]).toEqual(expect.objectContaining({ retentionTotal: 18_000 })); // 6 % por no declarante
    expect(purchaseRepo.created[0]).toEqual(expect.objectContaining({ retentionTotal: 0 }));
  });

  it("does not withhold anything when the company is not a withholding agent (art. 368 E.T.)", async () => {
    const { useCase, purchaseRepo } = makeUseCase(undefined, { agent: false });
    const result = await withTenantContext(() =>
      useCase.execute({ ...BASE_INPUT, withholdings: [{ withholdingConceptId: RETEICA_CONCEPT.id, base: 100_000 }] })
    );
    expect(purchaseRepo.created[0]).toEqual(expect.objectContaining({ retentionTotal: 0, withholdings: [] }));
    expect(result.skippedWithholdings[0]).toMatch(/no es agente de retencion/);
  });
});

describe("CreatePurchaseUseCase — fecha real de la compra", () => {
  const NOT_OBLIGATED = { ...SUPPLIER, isObligatedToInvoice: false };

  it("posts the journal entry and the support document with the real purchase date", async () => {
    const { useCase, postPurchaseJournalEntry, generateElectronicSupportDocument } = makeUseCase(undefined, { supplier: NOT_OBLIGATED });
    const date = new Date("2026-11-11T00:00:00Z");
    await withTenantContext(() => useCase.execute({ ...BASE_INPUT, date }));
    expect(postPurchaseJournalEntry.execute).toHaveBeenCalledWith(expect.objectContaining({ date }));
    expect(generateElectronicSupportDocument.execute).toHaveBeenCalledWith(expect.objectContaining({ operationDate: date }));
  });

  it("sends no operation date when the purchase is registered the same day", async () => {
    const { useCase, generateElectronicSupportDocument } = makeUseCase(undefined, { supplier: NOT_OBLIGATED });
    await withTenantContext(() => useCase.execute(BASE_INPUT));
    expect(generateElectronicSupportDocument.execute).toHaveBeenCalledWith(expect.objectContaining({ operationDate: null }));
  });

  it("rejects a future date before creating anything", async () => {
    const { useCase, purchaseRepo } = makeUseCase();
    const tomorrow = new Date(Date.now() + 2 * 86_400_000);
    await expect(withTenantContext(() => useCase.execute({ ...BASE_INPUT, date: tomorrow }))).rejects.toThrow(/posterior a hoy/);
    expect(purchaseRepo.created).toHaveLength(0);
  });

  it("rejects a date inside a closed accounting period before creating anything", async () => {
    const { useCase, purchaseRepo } = makeUseCase(undefined, { closedPeriod: { year: 2026, month: 10 } });
    await expect(withTenantContext(() => useCase.execute({ ...BASE_INPUT, date: new Date("2026-10-20T00:00:00Z") }))).rejects.toThrow("10/2026 esta cerrado");
    expect(purchaseRepo.created).toHaveLength(0);
  });
});
