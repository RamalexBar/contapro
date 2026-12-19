import { prisma } from "../../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ValidationError } from "../../../../shared/errors/app-error";
import { recordKardexEntry } from "./kardex-writer";
import { addCostLayer, consumeCostLayers, refreshCurrentCost } from "./cost-layers";

export interface DocumentStockLine {
  productId: string;
  quantity: number;
  /** Solo para devolver (IN): costo unitario con que habia salido. */
  unitCost?: number;
}

/**
 * Salida o regreso de mercancia por un documento que no es venta del POS (hoy: remisiones), todo
 * en UNA transaccion: si un producto no alcanza, no se mueve ninguno. Sale al costo PEPS real
 * (mismas capas que ventas y ajustes) y queda en el kardex con referenceType/referenceId del
 * documento. Devuelve el costo unitario de cada linea, para el asiento y para devolverla igual.
 */
export class PrismaDocumentStockIssuer {
  async issue(params: {
    branchId: string;
    lines: DocumentStockLine[];
    direction: "OUT" | "IN";
    reference: { type: string; id: string };
    userId: string;
  }): Promise<{ unitCosts: number[]; totalCost: number }> {
    const companyId = getTenantContext().companyId;
    const { branchId, direction, reference, userId } = params;
    return prisma.$transaction(async (tx) => {
      const unitCosts: number[] = [];
      let totalCost = 0;
      for (const line of params.lines) {
        const product = await tx.product.findFirst({ where: { id: line.productId }, select: { id: true, name: true } });
        if (!product) throw new ValidationError("Uno de los productos no existe en esta empresa");
        const stock = await tx.productBranchStock.findFirst({ where: { productId: line.productId, branchId } });
        const record = async (segment: { layerId: string | null; quantity: number; unitCost: number }) => {
          const movement = await tx.stockMovement.create({
            data: {
              companyId,
              branchId,
              productId: line.productId,
              batchId: segment.layerId,
              type: direction === "OUT" ? "ADJUSTMENT_OUT" : "ADJUSTMENT_IN",
              quantity: segment.quantity,
              unitCost: segment.unitCost,
              referenceType: reference.type,
              referenceId: reference.id,
              createdByUserId: userId,
            },
          });
          await recordKardexEntry(tx, { branchId, productId: line.productId, movementId: movement.id });
        };

        let lineCost = 0;
        if (direction === "OUT") {
          if (Number(stock?.quantity ?? 0) < line.quantity) {
            throw new ValidationError(`No hay existencias suficientes de «${product.name}» en esta sucursal (hay ${Number(stock?.quantity ?? 0)})`);
          }
          await consumeCostLayers(tx, { productId: line.productId, branchId, quantity: line.quantity }, async (segment) => {
            lineCost += segment.quantity * segment.unitCost;
            await tx.productBranchStock.updateMany({ where: { productId: line.productId, branchId }, data: { quantity: { decrement: segment.quantity } } });
            await record(segment);
          });
        } else {
          const unitCost = line.unitCost ?? 0;
          lineCost = line.quantity * unitCost;
          await tx.productBranchStock.upsert({
            where: { productId_branchId: { productId: line.productId, branchId } },
            create: { companyId, productId: line.productId, branchId, quantity: line.quantity },
            update: { quantity: { increment: line.quantity } },
          });
          const layerId = await addCostLayer(tx, { productId: line.productId, branchId, quantity: line.quantity, unitCost, batchNumber: `${reference.type.toUpperCase()}-${Date.now()}` });
          await record({ layerId, quantity: line.quantity, unitCost });
        }
        await refreshCurrentCost(tx, line.productId);
        unitCosts.push(line.quantity ? Math.round((lineCost / line.quantity) * 10000) / 10000 : 0);
        totalCost += lineCost;
      }
      return { unitCosts, totalCost: Math.round(totalCost * 100) / 100 };
    });
  }
}
