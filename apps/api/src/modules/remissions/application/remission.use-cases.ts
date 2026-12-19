import { randomUUID } from "node:crypto";
import { calculateTax, round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../shared/context/request-context";
import { ValidationError } from "../../../shared/errors/app-error";
import type { AuditService } from "../../audit/application/audit.service";
import type { PostInventoryJournalEntryUseCase } from "../../accounting/application/use-cases/post-inventory-journal-entry.use-case";
import { remissionLabel, type IRemissionRepository, type IRemissionStockIssuer, type RemissionRecord } from "../domain/remission.repository";

export interface CreateRemissionInput {
  branchId: string;
  customerId: string;
  date: Date;
  observation?: string | null;
  items: { productId?: string | null; description: string; quantity: number; unitPrice: number; taxPercent: number }[];
}

/** Lo minimo del cliente: que exista en la empresa. */
export interface IRemissionCustomerReader {
  findByIdOrThrow(id: string): Promise<{ id: string }>;
}

export const REMISSION_SOURCE = "Remission";

/**
 * Remisiones (como en Siigo): la mercancia sale hoy con su documento y se factura despues.
 * - Crear: descuenta el inventario de las lineas con producto (PEPS, todo o nada) y contabiliza
 *   Costo de ventas 6135 / Inventarios 1435. El ingreso se reconoce al facturar (factura manual).
 * - Facturar: la pantalla de factura se llena con la remision; al guardarla queda INVOICED.
 * - Anular (solo pendiente): la mercancia vuelve al mismo costo y se reversa el asiento.
 */
export class RemissionUseCases {
  constructor(
    private readonly repo: IRemissionRepository,
    private readonly customers: IRemissionCustomerReader,
    private readonly stock: IRemissionStockIssuer,
    private readonly postInventoryEntry: Pick<PostInventoryJournalEntryUseCase, "execute">,
    private readonly audit: AuditService
  ) {}

  async create(input: CreateRemissionInput): Promise<RemissionRecord> {
    if (input.items.length === 0) throw new ValidationError("La remisión debe tener al menos una línea");
    await this.customers.findByIdOrThrow(input.customerId);
    const userId = getTenantContext().userId;
    const id = randomUUID();

    let subtotal = 0;
    let taxTotal = 0;
    const items = input.items.map((item) => {
      if (!(item.quantity > 0)) throw new ValidationError("Las cantidades deben ser mayores a cero");
      const lineSubtotal = round2(item.unitPrice * item.quantity);
      const tax = calculateTax(lineSubtotal, item.taxPercent);
      subtotal = round2(subtotal + lineSubtotal);
      taxTotal = round2(taxTotal + tax);
      return { productId: item.productId || null, description: item.description.trim(), quantity: item.quantity, unitPrice: item.unitPrice, taxPercent: item.taxPercent, total: round2(lineSubtotal + tax), unitCost: 0 };
    });

    const stockLines = items.map((item, index) => ({ item, index })).filter(({ item }) => item.productId);
    let costTotal = 0;
    if (stockLines.length) {
      const issued = await this.stock.issue({
        branchId: input.branchId,
        lines: stockLines.map(({ item }) => ({ productId: item.productId!, quantity: item.quantity })),
        direction: "OUT",
        reference: { type: REMISSION_SOURCE, id },
        userId,
      });
      stockLines.forEach(({ index }, i) => (items[index]!.unitCost = issued.unitCosts[i] ?? 0));
      costTotal = issued.totalCost;
    }

    const remission = await this.repo.create({
      id,
      branchId: input.branchId,
      customerId: input.customerId,
      date: input.date,
      observation: input.observation?.trim() || null,
      subtotal,
      taxTotal,
      total: round2(subtotal + taxTotal),
      costTotal,
      createdByUserId: userId,
      items,
    });

    await this.audit.record({
      action: "REMISSION_CREATED",
      entityType: "Remission",
      entityId: remission.id,
      description: `Remisión ${remissionLabel(remission.number)} a ${remission.customerName} por ${remission.total}`,
    });
    await this.postInventoryEntry.execute({
      kind: "COST_OF_SALES",
      amount: costTotal,
      date: input.date,
      branchId: input.branchId,
      sourceType: REMISSION_SOURCE,
      sourceId: remission.id,
      description: `Remisión ${remissionLabel(remission.number)} - ${remission.customerName}`,
    });
    return remission;
  }

  async cancel(id: string): Promise<RemissionRecord> {
    const remission = await this.repo.findByIdOrThrow(id);
    if (remission.status !== "PENDING") {
      throw new ValidationError(remission.status === "INVOICED" ? "La remisión ya está facturada: anule la factura con nota crédito" : "La remisión ya está anulada");
    }
    if (!(await this.repo.markCancelled(id))) throw new ValidationError("La remisión cambió mientras tanto; recargue la página");
    const back = remission.items.filter((i) => i.productId);
    if (back.length) {
      await this.stock.issue({
        branchId: remission.branchId,
        lines: back.map((i) => ({ productId: i.productId!, quantity: i.quantity, unitCost: i.unitCost })),
        direction: "IN",
        reference: { type: REMISSION_SOURCE, id },
        userId: getTenantContext().userId,
      });
    }
    await this.audit.record({
      action: "REMISSION_CANCELLED",
      entityType: "Remission",
      entityId: id,
      description: `Remisión ${remissionLabel(remission.number)} anulada; la mercancía volvió al inventario`,
    });
    await this.postInventoryEntry.execute({
      kind: "COST_OF_SALES_RETURN",
      amount: remission.costTotal,
      date: new Date(),
      branchId: remission.branchId,
      sourceType: `${REMISSION_SOURCE}Cancel`,
      sourceId: id,
      description: `Anulación remisión ${remissionLabel(remission.number)} - ${remission.customerName}`,
    });
    return this.repo.findByIdOrThrow(id);
  }

  /** La llama CreateManualInvoice cuando la factura nace de una remision. */
  async markInvoiced(id: string, manualInvoiceId: string): Promise<void> {
    const remission = await this.repo.findByIdOrThrow(id);
    if (remission.status !== "PENDING" || !(await this.repo.markInvoiced(id, manualInvoiceId))) {
      throw new ValidationError(`La remisión ${remissionLabel(remission.number)} ya no está pendiente por facturar`);
    }
    await this.audit.record({
      action: "REMISSION_INVOICED",
      entityType: "Remission",
      entityId: id,
      description: `Remisión ${remissionLabel(remission.number)} facturada`,
      metadata: { manualInvoiceId },
    });
  }

  /** Antes de crear la factura: falla temprano si la remision no se puede facturar. */
  async assertInvoiceable(id: string): Promise<RemissionRecord> {
    const remission = await this.repo.findByIdOrThrow(id);
    if (remission.status !== "PENDING") throw new ValidationError(`La remisión ${remissionLabel(remission.number)} ya no está pendiente por facturar`);
    return remission;
  }

  list(filter: { status?: "PENDING" | "INVOICED" | "CANCELLED"; customerId?: string }) {
    return this.repo.list(filter);
  }

  get(id: string) {
    return this.repo.findByIdOrThrow(id);
  }
}
