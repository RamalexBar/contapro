import { calculateTax, round2 } from "@erp/shared-utils";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { PostPurchaseJournalEntryUseCase, PurchaseEntryLine } from "../../../accounting/application/use-cases/post-purchase-journal-entry.use-case";
import type { PostSupplierPaymentJournalEntryUseCase } from "../../../accounting/application/use-cases/post-supplier-payment-journal-entry.use-case";
import type { SupplierTaxStatus } from "../../../accounting/application/resolve-purchase-withholding";
import type { GenerateElectronicSupportDocumentUseCase } from "../../../electronic-invoicing/application/use-cases/generate-electronic-support-document.use-case";
import type { IWithholdingConceptRepository } from "../../../accounting/domain/withholding-concept.repository";
import type { IFinancialPeriodRepository } from "../../../accounting/domain/financial-period.repository";
import { sumWithholdingsByType } from "../../../accounting/application/sum-withholdings-by-type";
import { retefuenteAccountForConcept, sumRetefuenteByAccount } from "../../../accounting/application/retefuente-accounts";
import { resolvePurchaseWithholding } from "../../../accounting/application/resolve-purchase-withholding";
import type { ISupplierRepository } from "../../domain/supplier.repository";
import type { ComputedPurchaseWithholding, CreatePurchaseData, IPurchaseRepository, PurchaseExpenseLine, PurchaseRecord } from "../../domain/purchase.repository";
import type { IProductRepository } from "../../../inventory/product/domain/product.repository";
import type { CreateProductUseCase } from "../../../inventory/product/application/use-cases/create-product.use-case";
import { createSkuSequence, normalizeSkuKey } from "../../../inventory/product/application/sku-sequence";
import type { ReceiveGoodsUseCase } from "./receive-goods.use-case";
import type { RegisterSupplierPaymentUseCase } from "./register-supplier-payment.use-case";

/** Entrada de retencion pedida por quien registra la compra, antes de resolver el concepto. */
export interface PurchaseWithholdingInput {
  withholdingConceptId: string;
  base: number;
}

/** Producto que trae la factura y todavia no existe en Contapro -- se crea al registrar la compra. */
export interface PurchaseNewProductInput {
  name: string;
  /** Precio de venta antes de IVA, igual que en el formulario de producto. */
  salePrice: number;
  taxRate?: number;
  barcode?: string;
  unit?: string;
}

/** Renglon de la factura que entra al inventario: un producto existente (productId) o uno nuevo. */
export interface PurchaseItemInput {
  productId?: string;
  newProduct?: PurchaseNewProductInput;
  quantity: number;
  /** Costo unitario antes de IVA (ya con el descuento del proveedor, si lo hubo). */
  unitCost: number;
}

export type CreatePurchaseInput = Omit<CreatePurchaseData, "retentionTotal" | "withholdings"> & {
  withholdings: PurchaseWithholdingInput[];
  items?: PurchaseItemInput[];
  /** Cuentas cambiadas en «Ver contabilizacion» (clave del renglon -> cuenta), ver PurchaseEntryLine. */
  accountOverrides?: Record<string, string>;
};

/** Datos tributarios de un proveedor que todavia no existe (empleado o proveedor rapido), para la vista previa. */
export interface PurchasePreviewSupplierProfile {
  incomeTaxDeclarant: boolean;
  simpleTaxRegime: boolean;
}

export type PurchasePreviewInput = Omit<CreatePurchaseInput, "supplierId"> & {
  supplierId?: string;
  supplierProfile?: PurchasePreviewSupplierProfile;
};

/** Lo que mostraria «Ver contabilizacion»: el comprobante de la compra y, de contado, el del pago. */
export interface PurchaseEntryPreview {
  lines: PurchaseEntryLine[];
  paymentLines: Array<Omit<PurchaseEntryLine, "key">>;
  retentionTotal: number;
  netTotal: number;
  skippedWithholdings: string[];
}

type SupplierForWithholding = SupplierTaxStatus & { incomeTaxDeclarant: boolean };

/** UVT del año (parametros legales del panel de plataforma) y si la empresa es agente de retencion. */
export interface IUvtProvider {
  uvtForYear(year: number): Promise<number | null>;
  /** false = no practica retenciones (art. 368 E.T.). Sin el dato, se asume que si. */
  isWithholdingAgent?(): Promise<boolean>;
}

export type CreatePurchaseResult = PurchaseRecord & {
  /** Retenciones pedidas que no se practicaron (la base no alcanza el minimo), con el motivo. */
  skippedWithholdings: string[];
  /** Recepcion de mercancia creada con la compra -- null si la compra no trajo productos. */
  goodsReceiptId: string | null;
  createdProductIds: string[];
};

/** Dependencias de inventario: solo se usan cuando la compra trae renglones de productos. */
export interface PurchaseInventoryDeps {
  productRepo: IProductRepository;
  createProduct: CreateProductUseCase;
  receiveGoods: ReceiveGoodsUseCase;
}

const DEFAULT_NEW_PRODUCT_TAX_RATE = 19;
// Diferencia admitida entre la suma de los renglones y el subtotal de la factura, por redondeo de
// costos unitarios (ej. 3 x 333,33 contra 1.000): un peso por renglon.
const ITEMS_ROUNDING_TOLERANCE_PER_LINE = 1;

/**
 * Registro minimo de una factura de compra: crea el Purchase + su AccountPayable y contabiliza
 * de una vez el comprobante (Inventario, o la cuenta de `destinationAccount` si es un servicio,
 * + IVA descontable vs Proveedores). La orden de compra/recepcion de mercancia es un flujo
 * interno (PurchaseOrder/GoodsReceipt, con catalogo de productos e inventario reales) separado
 * de este -- un POS externo con su propio catalogo nunca las usa, solo esto (ver
 * public-api/README.md, decision confirmada con el usuario 2026-10-02).
 *
 * Si la compra trae `items` (renglones de la factura, normalmente leidos de la foto), ademas entra
 * la mercancia al inventario en el mismo paso: crea los productos nuevos, registra un GoodsReceipt
 * enlazado a la compra (purchaseId) y suma existencias/costo promedio igual que la recepcion contra
 * una orden de compra. Los renglones deben sumar el subtotal de la factura, porque el comprobante
 * debita Inventario (1435) por ese subtotal y el kardex tiene que valer lo mismo.
 */
export class CreatePurchaseUseCase {
  constructor(
    private readonly purchaseRepo: IPurchaseRepository,
    private readonly supplierRepo: ISupplierRepository,
    private readonly withholdingConceptRepo: IWithholdingConceptRepository,
    private readonly postPurchaseJournalEntry: PostPurchaseJournalEntryUseCase,
    private readonly generateElectronicSupportDocument: GenerateElectronicSupportDocumentUseCase,
    private readonly audit: AuditService,
    private readonly inventory: PurchaseInventoryDeps,
    private readonly uvtProvider: IUvtProvider | null = null,
    private readonly periodRepo: IFinancialPeriodRepository | null = null,
    // Compras de contado: el pago se registra en el mismo paso (mismo caso de uso que un abono).
    private readonly payNow: Pick<RegisterSupplierPaymentUseCase, "execute"> | null = null,
    private readonly paymentEntry: Pick<PostSupplierPaymentJournalEntryUseCase, "buildLines"> | null = null
  ) {}

  /**
   * «Ver contabilizacion» (como Siigo): el comprobante que quedaria, sin crear la compra. Usa las
   * mismas validaciones y el mismo armado de renglones que execute(), asi lo que se ve es lo que queda.
   */
  async preview(data: PurchasePreviewInput): Promise<PurchaseEntryPreview> {
    let supplier: SupplierForWithholding;
    if (data.supplierId) {
      supplier = await this.supplierRepo.findByIdOrThrow(data.supplierId);
    } else if (data.supplierProfile) {
      supplier = { ...data.supplierProfile, selfWithholder: false, largeTaxpayer: false };
    } else {
      throw new ValidationError("Elija el proveedor");
    }
    const prepared = await this.prepare(data, supplier);
    const payableAccountId = data.accountOverrides?.pagar ?? data.payment?.payableAccountId ?? null;
    const lines = await this.postPurchaseJournalEntry.buildLines({
      invoiceNumber: data.invoiceNumber,
      subtotal: data.subtotal,
      taxTotal: data.taxTotal,
      total: data.total,
      retentionTotal: prepared.retentionTotal,
      withholdingsByType: sumWithholdingsByType(prepared.computedWithholdings),
      retefuenteByAccount: sumRetefuenteByAccount(prepared.computedWithholdings),
      currency: data.currency,
      exchangeRate: data.exchangeRate,
      destinationAccount: data.destinationAccount,
      destinationLines: prepared.expenseLines.length > 0 ? groupExpenseLinesByAccount(prepared.expenseLines) : undefined,
      payableAccountId,
      accountOverrides: data.accountOverrides,
    });
    const netTotal = round2(data.total - prepared.retentionTotal);
    const paidNow = data.payment?.form === "CASH" || data.payment?.form === "BANK";
    const paymentLines =
      paidNow && netTotal > 0 && this.paymentEntry
        ? await this.paymentEntry.buildLines({
            amount: netTotal,
            method: data.payment!.form === "CASH" ? "CASH" : "TRANSFER",
            bankAccountId: data.payment!.form === "BANK" ? data.payment!.bankAccountId : undefined,
            cashAccountId: data.payment!.form === "CASH" ? data.payment!.cashAccountId : undefined,
            payableAccountId,
          })
        : [];
    return { lines, paymentLines, retentionTotal: prepared.retentionTotal, netTotal, skippedWithholdings: prepared.skippedWithholdings };
  }

  async execute(input: CreatePurchaseInput): Promise<CreatePurchaseResult> {
    const supplier = await this.supplierRepo.findByIdOrThrow(input.supplierId);
    // Cuenta por pagar cambiada en «Ver contabilizacion»: queda en la cuenta por pagar, asi el
    // abono (o el pago de contado) la debita a ella misma.
    const data: CreatePurchaseInput = input.accountOverrides?.pagar
      ? { ...input, payment: { ...(input.payment ?? { form: "CREDIT" }), payableAccountId: input.accountOverrides.pagar } }
      : input;
    const { expenseLines, withholdingInputs, isAgent, retentionTotal, computedWithholdings, skippedWithholdings, items } = await this.prepare(data, supplier);

    // Antes de la compra: si crear un producto falla, todavia no hay compra ni comprobante a medias.
    const createdProductIds: string[] = [];
    const receiptItems: { productId: string; quantity: number; unitCost: number }[] = [];
    // Nombre de cada renglon para el documento soporte (null = producto existente, se busca solo si hace falta).
    const itemNames: (string | null)[] = [];
    if (items.length > 0) {
      const taken = await this.inventory.productRepo.listTakenIdentifiers();
      const nextSku = createSkuSequence(taken.skus);
      for (const item of items) {
        let productId = item.productId;
        if (!productId && item.newProduct) {
          const product = await this.inventory.createProduct.execute(
            {
              sku: nextSku(),
              name: item.newProduct.name.trim(),
              unit: item.newProduct.unit || "UN",
              // El costo real lo fija la recepcion de abajo (promedio con 0 existencias = este costo).
              currentCost: item.unitCost,
              currentPrice: item.newProduct.salePrice,
              taxRate: item.newProduct.taxRate ?? DEFAULT_NEW_PRODUCT_TAX_RATE,
              barcode: item.newProduct.barcode?.trim() || undefined,
              initialStock: 0,
              minStock: 0,
              maxStock: 0,
            },
            data.branchId
          );
          productId = product.id;
          createdProductIds.push(product.id);
        }
        receiptItems.push({ productId: productId!, quantity: item.quantity, unitCost: item.unitCost });
        itemNames.push(item.newProduct ? item.newProduct.name.trim() : null);
      }
    }

    const { accountOverrides, ...purchaseData } = data;
    const purchase = await this.purchaseRepo.create({ ...purchaseData, retentionTotal, withholdings: computedWithholdings });

    await this.audit.record({
      action: "PURCHASE_REGISTERED",
      entityType: "Purchase",
      entityId: purchase.id,
      description: `Compra registrada: factura ${purchase.invoiceNumber} por ${purchase.total}`,
    });

    const journalEntry = await this.postPurchaseJournalEntry.execute({
      purchaseId: purchase.id,
      branchId: purchase.branchId,
      // Fecha real de la factura si se mando (ej. API publica, POS sincroniza dias despues) --
      // si no, el momento del registro, igual que siempre.
      date: data.date ?? purchase.createdAt,
      invoiceNumber: purchase.invoiceNumber,
      subtotal: purchase.subtotal,
      taxTotal: purchase.taxTotal,
      total: purchase.total,
      retentionTotal: purchase.retentionTotal,
      withholdingsByType: sumWithholdingsByType(purchase.withholdings),
      retefuenteByAccount: sumRetefuenteByAccount(purchase.withholdings),
      currency: purchase.currency,
      exchangeRate: purchase.exchangeRate,
      destinationAccount: data.destinationAccount,
      destinationLines: expenseLines.length > 0 ? groupExpenseLinesByAccount(expenseLines) : undefined,
      payableAccountId: data.payment?.payableAccountId ?? null,
      accountOverrides,
    });
    if (journalEntry) {
      await this.purchaseRepo.setJournalEntryId(purchase.id, journalEntry.id);
      purchase.journalEntryId = journalEntry.id;
    }

    let goodsReceiptId: string | null = null;
    if (receiptItems.length > 0) {
      const receipt = await this.inventory.receiveGoods.execute({
        branchId: purchase.branchId,
        supplierId: purchase.supplierId,
        purchaseId: purchase.id,
        items: receiptItems,
      });
      goodsReceiptId = receipt.id;
    }

    // De contado (como la forma de pago de Siigo): el pago sale de una vez de la caja o del banco.
    const paidNow = data.payment?.form === "CASH" || data.payment?.form === "BANK";
    const netTotal = round2(purchase.total - purchase.retentionTotal);
    if (paidNow && netTotal > 0 && this.payNow) {
      await this.payNow.execute({
        accountPayableId: purchase.accountPayableId,
        amount: netTotal,
        method: data.payment!.form === "CASH" ? "CASH" : "TRANSFER",
        bankAccountId: data.payment!.form === "BANK" ? data.payment!.bankAccountId : undefined,
        cashAccountId: data.payment!.form === "CASH" ? data.payment!.cashAccountId : undefined,
        paidAt: data.date,
      });
    }

    if (!supplier.isObligatedToInvoice) {
      // El proveedor no puede expedir su propia factura electronica -- la empresa, como
      // compradora, debe generar el documento soporte. No bloquea el registro de la compra si
      // falla (ej. sin resolucion de numeracion vigente para documento soporte).
      try {
        const names: string[] = [];
        for (const [i, name] of itemNames.entries()) {
          names.push(name ?? (await this.inventory.productRepo.findById(receiptItems[i]!.productId))?.toProps?.name ?? "Producto");
        }
        await this.generateElectronicSupportDocument.execute({
          purchaseId: purchase.id,
          branchId: purchase.branchId,
          supplierId: data.supplierId,
          issueDate: purchase.createdAt,
          subtotal: purchase.subtotal,
          taxTotal: purchase.taxTotal,
          total: purchase.total,
          supplierReference: purchase.invoiceNumber,
          lines:
            expenseLines.length > 0
              ? expenseSupportDocumentLines(purchase, expenseLines)
              : supportDocumentLines(purchase, receiptItems, names, data.destinationAccount ? "Servicio" : "Compra"),
          // La retencion va en cada renglon (asi la recibe Factus): solo cuando se practico sobre
          // todo el subtotal; una base parcial no se puede repartir por renglon sin inventar.
          // Con renglones de gasto, cada renglon lleva la suya (ver expenseSupportDocumentLines).
          withholdings:
            expenseLines.length > 0
              ? []
              : purchase.withholdings
                  .filter((w) => Math.abs(w.base - purchase.subtotal) <= 1)
                  .map((w) => ({ type: w.type, ratePercent: w.ratePercent })),
          // De contado no queda a credito: el documento soporte sale con forma de pago contado.
          dueDate: paidNow ? null : purchase.dueDate,
          operationDate: data.date ?? null,
        });
      } catch (err) {
        await this.audit.record({
          action: "ELECTRONIC_SUPPORT_DOCUMENT_GENERATION_FAILED",
          entityType: "Purchase",
          entityId: purchase.id,
          description: `No se pudo generar el documento soporte electronico: ${(err as Error).message}`,
          metadata: {},
        });
      }
    }

    if (!isAgent && withholdingInputs.length > 0) {
      skippedWithholdings.push("La empresa no es agente de retencion (Datos de la empresa): no se practican retenciones");
    }
    return { ...purchase, goodsReceiptId, createdProductIds, skippedWithholdings };
  }

  /** Validaciones y retenciones de la compra, sin guardar nada (las comparten execute y preview). */
  private async prepare(data: PurchasePreviewInput, supplier: SupplierForWithholding) {
    // Fecha real de la compra (registrada dias despues): va al comprobante y al documento soporte.
    // Se revisa antes de crear nada, para no dejar una compra sin comprobante.
    if (data.date) {
      if (data.date.toISOString().slice(0, 10) > new Date(Date.now() - 5 * 3_600_000).toISOString().slice(0, 10)) {
        throw new ValidationError("La fecha de la compra no puede ser posterior a hoy");
      }
      const closed = await this.periodRepo?.findClosed(data.date.getUTCFullYear(), data.date.getUTCMonth() + 1);
      if (closed) {
        throw new ValidationError(`El periodo contable ${closed.month}/${closed.year} esta cerrado: no se puede registrar una compra con esa fecha`);
      }
    }

    const expectedTotal = round2(data.subtotal + data.taxTotal);
    if (expectedTotal !== round2(data.total)) {
      throw new ValidationError(`El total (${data.total}) no coincide con subtotal + IVA (${expectedTotal})`);
    }

    const expenseLines = data.expenseLines ?? [];
    const withholdingInputs = [...data.withholdings, ...this.validateExpenseLines(data, expenseLines)];
    // Banco sin elegir = banco principal (igual que en un abono).
    if ((data.payment?.form === "BANK" || data.payment?.form === "CASH") && !this.payNow) {
      throw new ValidationError("El pago de contado no esta disponible");
    }

    // Retenciones que la empresa (compradora) le practica a este proveedor -- a diferencia de
    // ventas, aqui Contapro es quien retiene, ver post-purchase-journal-entry.use-case.ts. No
    // afectan `total` (el bruto legal de la factura del proveedor), solo lo que efectivamente se
    // le paga (ver PrismaPurchaseRepository.create, AccountPayable queda neto).
    let retentionTotal = 0;
    const computedWithholdings: ComputedPurchaseWithholding[] = [];
    const skippedWithholdings: string[] = [];
    const uvt = withholdingInputs.length > 0 && this.uvtProvider ? await this.uvtProvider.uvtForYear(new Date().getFullYear()) : null;
    // Si la empresa no es agente de retencion, ninguna retencion se practica.
    const isAgent = withholdingInputs.length > 0 && this.uvtProvider?.isWithholdingAgent ? await this.uvtProvider.isWithholdingAgent() : true;
    for (const w of isAgent ? withholdingInputs : []) {
      const concept = await this.withholdingConceptRepo.findByIdOrThrow(w.withholdingConceptId);
      if (!concept.isActive) {
        throw new ValidationError(`El concepto de retencion ${concept.code} esta inactivo`);
      }
      if (w.base > data.subtotal) {
        throw new ValidationError(`La base de retencion (${w.base}) no puede superar el subtotal de la compra (${data.subtotal})`);
      }
      // Base minima en UVT y tarifa de no declarante (ver resolve-purchase-withholding.ts).
      const decision = resolvePurchaseWithholding({
        concept,
        base: w.base,
        purchaseSubtotal: data.subtotal,
        supplierDeclarant: supplier.incomeTaxDeclarant,
        uvt,
        supplierTaxStatus: supplier,
      });
      if (!decision.applies) {
        skippedWithholdings.push(decision.reason ?? concept.code);
        continue;
      }
      const amount = calculateTax(w.base, decision.ratePercent);
      retentionTotal = round2(retentionTotal + amount);
      computedWithholdings.push({
        withholdingConceptId: concept.id,
        type: concept.type,
        base: w.base,
        ratePercent: decision.ratePercent,
        amount,
        // Cada retefuente a su subcuenta del PUC (servicios 236525, honorarios 236515...).
        accountCode: concept.type === "RETEFUENTE" ? retefuenteAccountForConcept(concept.code).code : null,
      });
    }

    const items = data.items ?? [];
    if (items.length > 0 && expenseLines.length > 0) {
      throw new ValidationError("Una compra con cuentas de gasto por renglon no puede traer productos para el inventario");
    }
    if (items.length > 0) await this.validateItems(data, items);

    return { expenseLines, withholdingInputs, isAgent, retentionTotal, computedWithholdings, skippedWithholdings, items };
  }

  /**
   * Renglones de gasto (tipo Siigo): deben sumar el subtotal al centavo (el comprobante debita
   * cada renglon). Devuelve sus retenciones agrupadas por concepto, con base = suma de renglones.
   */
  private validateExpenseLines(data: PurchasePreviewInput, lines: PurchaseExpenseLine[]): PurchaseWithholdingInput[] {
    if (lines.length === 0) return [];
    for (const [index, line] of lines.entries()) {
      if (!line.description.trim()) throw new ValidationError(`Renglon ${index + 1}: escriba la descripcion`);
      if (!(line.quantity > 0)) throw new ValidationError(`Renglon ${index + 1}: la cantidad debe ser mayor que cero`);
      if (!(line.unitPrice > 0)) throw new ValidationError(`Renglon ${index + 1}: el valor unitario debe ser mayor que cero`);
    }
    const linesTotal = round2(lines.reduce((sum, l) => sum + lineAmount(l), 0));
    if (linesTotal !== round2(data.subtotal)) {
      throw new ValidationError(`Los renglones suman ${linesTotal} y el subtotal de la compra es ${round2(data.subtotal)}`);
    }
    const withLineWithholding = lines.some((l) => l.withholdingConceptId);
    if (withLineWithholding && data.withholdings.length > 0) {
      throw new ValidationError("Las retenciones van en cada renglon o en la compra completa, no en los dos");
    }
    const bases = new Map<string, number>();
    for (const l of lines) {
      if (l.withholdingConceptId) bases.set(l.withholdingConceptId, round2((bases.get(l.withholdingConceptId) ?? 0) + lineAmount(l)));
    }
    return [...bases].map(([withholdingConceptId, base]) => ({ withholdingConceptId, base }));
  }

  /** Todo se revisa antes de crear nada (productos, compra o comprobante). */
  private async validateItems(data: PurchasePreviewInput, items: PurchaseItemInput[]): Promise<void> {
    if (data.destinationAccount) {
      throw new ValidationError("Una compra de servicios (con cuenta de gasto) no puede traer productos para el inventario");
    }

    const itemsTotal = round2(items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0));
    const tolerance = items.length * ITEMS_ROUNDING_TOLERANCE_PER_LINE;
    if (Math.abs(itemsTotal - round2(data.subtotal)) > tolerance) {
      throw new ValidationError(
        `Los productos suman ${itemsTotal} y el subtotal de la factura es ${round2(data.subtotal)}. Revisa cantidades y costos (antes de IVA y con descuentos)`
      );
    }

    const taken = await this.inventory.productRepo.listTakenIdentifiers();
    const takenBarcodes = new Set(taken.barcodes.map(normalizeSkuKey));
    const newBarcodes = new Set<string>();

    for (const [index, item] of items.entries()) {
      const line = index + 1;
      if (item.productId) {
        const product = await this.inventory.productRepo.findById(item.productId);
        if (!product) throw new ValidationError(`Renglon ${line}: el producto elegido no existe`);
        continue;
      }
      if (!item.newProduct) throw new ValidationError(`Renglon ${line}: elige un producto o crea uno nuevo`);
      const barcode = item.newProduct.barcode?.trim();
      if (barcode) {
        const key = normalizeSkuKey(barcode);
        if (takenBarcodes.has(key)) {
          throw new ValidationError(
            `Renglon ${line}: el codigo de barras ${barcode} ya es de otro producto. Elige ese producto en vez de crear uno nuevo`
          );
        }
        if (newBarcodes.has(key)) throw new ValidationError(`Renglon ${line}: el codigo de barras ${barcode} esta repetido en la factura`);
        newBarcodes.add(key);
      }
    }
  }
}

function lineAmount(line: { quantity: number; unitPrice: number }): number {
  return round2(line.quantity * line.unitPrice);
}

/** Un debito por cuenta: renglones con la misma cuenta se suman. */
export function groupExpenseLinesByAccount(lines: PurchaseExpenseLine[]) {
  const byCode = new Map<string, { account: { code: string; name: string }; amount: number; description: string }>();
  for (const line of lines) {
    const current = byCode.get(line.account.code);
    if (current) {
      current.amount = round2(current.amount + lineAmount(line));
      current.description = `${current.description}; ${line.description.trim()}`;
    } else {
      byCode.set(line.account.code, { account: line.account, amount: lineAmount(line), description: line.description.trim() });
    }
  }
  return [...byCode.values()];
}

/** Renglones del documento soporte desde los renglones de gasto, cada uno con su retencion aplicada. */
export function expenseSupportDocumentLines(
  purchase: { subtotal: number; taxTotal: number; withholdings: ComputedPurchaseWithholding[] },
  lines: PurchaseExpenseLine[]
) {
  const taxPercent = purchaseTaxRate(purchase.subtotal, purchase.taxTotal);
  return lines.map((line, i) => {
    const applied = line.withholdingConceptId ? purchase.withholdings.find((w) => w.withholdingConceptId === line.withholdingConceptId) : undefined;
    return {
      code: `DS-${i + 1}`,
      description: line.description.trim(),
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxPercent,
      withholdings: applied ? [{ type: applied.type, ratePercent: applied.ratePercent }] : [],
    };
  });
}

/** Tarifa de IVA de la compra (las compras guardan solo el IVA total): la estandar mas cercana. */
export function purchaseTaxRate(subtotal: number, taxTotal: number): number {
  if (subtotal <= 0 || taxTotal <= 0) return 0;
  const effective = (taxTotal / subtotal) * 100;
  const standard = [19, 5].find((rate) => Math.abs(effective - rate) <= 0.5);
  return standard ?? round2(effective);
}

/**
 * Renglones del documento soporte: los productos que entraron al inventario o, si la compra no
 * trajo productos (un servicio), un solo renglon por el subtotal.
 */
export function supportDocumentLines(
  purchase: { invoiceNumber: string; subtotal: number; taxTotal: number },
  items: { quantity: number; unitCost: number }[],
  names: string[],
  kind: string
) {
  const taxPercent = purchaseTaxRate(purchase.subtotal, purchase.taxTotal);
  if (items.length === 0) {
    return [{ code: "DS-1", description: `${kind} segun soporte ${purchase.invoiceNumber}`, quantity: 1, unitPrice: round2(purchase.subtotal), taxPercent }];
  }
  return items.map((item, i) => ({
    code: `DS-${i + 1}`,
    description: names[i] ?? "Producto",
    quantity: item.quantity,
    unitPrice: item.unitCost,
    taxPercent,
  }));
}
