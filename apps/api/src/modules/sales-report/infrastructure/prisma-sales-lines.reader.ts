import { prisma } from "../../../shared/prisma/prisma-client";
import type { ISalesLinesReader, SalesFilter, SalesLine } from "../domain/sales-report.reader";

const SOLD_STATUSES = ["COMPLETED", "RETURNED_PARTIAL", "RETURNED_FULL"] as const;
const VOID_NOTE_STATUSES = ["CANCELLED", "VOIDED", "REJECTED"];

/** Facturas que cuentan como venta: aceptadas por la DIAN desde Contapro, o historicas de Siigo salvo las que nunca
 * llegaron a la DIAN (importedDianStatus NOT_SENT). */
const VALID_INVOICE = {
  OR: [
    { electronicInvoice: { status: "ACCEPTED" as const } },
    { importedFrom: { not: null }, OR: [{ importedDianStatus: null }, { importedDianStatus: { not: "NOT_SENT" } }] },
  ],
};

/** Fecha en hora de Colombia (UTC-5, sin horario de verano). */
const bogotaDate = (d: Date) => new Date(d.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);

const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

type Base = Omit<SalesLine, "productKey" | "productName" | "sku" | "quantity" | "subtotal" | "tax" | "total">;

/**
 * Lineas de venta del periodo para los informes de ventas (por cliente, producto, vendedor, mes):
 *
 * - Punto de venta: ventas completadas (por fecha de la venta), devoluciones hechas en el periodo (negativas, con la
 *   parte proporcional de su linea, igual que Rentabilidad) y notas credito libres (descuento/ajuste, sin devolucion)
 *   repartidas proporcionalmente entre las lineas de la venta, como las contabiliza create-credit-note.use-case.ts.
 * - Factura electronica: solo las ACEPTADAS por la DIAN, por fecha de emision. Su anulacion (nota credito con
 *   manualInvoiceId) resta toda la factura en la fecha de la nota, asi el mes original no cambia despues de cerrado.
 *   Sus lineas son libres (sin producto del inventario): se agrupan por descripcion.
 */
export class PrismaSalesLinesReader implements ISalesLinesReader {
  async listLines(filter: SalesFilter): Promise<SalesLine[]> {
    const range = { gte: filter.from, lte: filter.to };
    const branchId = filter.branchId;
    const saleSelect = {
      id: true,
      createdAt: true,
      customerId: true,
      sellerUserId: true,
      total: true,
      items: { select: { id: true, productId: true, quantity: true, total: true, taxAmount: true } },
    } as const;
    const invoiceSelect = {
      id: true,
      issueDate: true,
      customerId: true,
      createdByUserId: true,
      externalSellerName: true,
      items: { select: { description: true, quantity: true, total: true, taxAmount: true } },
    } as const;

    const [sales, returns, posNotes, invoices, invoiceVoids] = await Promise.all([
      prisma.sale.findMany({ where: { status: { in: [...SOLD_STATUSES] }, createdAt: range, branchId }, select: saleSelect }),
      prisma.return.findMany({
        where: { createdAt: range, branchId, status: { notIn: ["CANCELLED", "REJECTED"] } },
        select: { createdAt: true, saleId: true, items: { select: { saleItemId: true, quantity: true } } },
      }),
      prisma.creditNote.findMany({
        where: { createdAt: range, branchId, saleId: { not: null }, returnId: null, status: { notIn: VOID_NOTE_STATUSES } },
        select: { createdAt: true, saleId: true, amount: true },
      }),
      prisma.manualInvoice.findMany({
        where: { issueDate: range, branchId, ...VALID_INVOICE },
        select: invoiceSelect,
      }),
      prisma.creditNote.findMany({
        where: { createdAt: range, branchId, manualInvoiceId: { not: null }, status: { notIn: VOID_NOTE_STATUSES } },
        select: { createdAt: true, manualInvoiceId: true },
      }),
    ]);

    // Ventas/facturas originales de devoluciones y anulaciones (pueden ser de otro periodo).
    const saleById = new Map(sales.map((s) => [s.id, s]));
    const missingSaleIds = [...new Set([...returns.map((r) => r.saleId), ...posNotes.map((n) => n.saleId!)])].filter((id) => !saleById.has(id));
    if (missingSaleIds.length) {
      for (const s of await prisma.sale.findMany({ where: { id: { in: missingSaleIds } }, select: saleSelect })) saleById.set(s.id, s);
    }
    const invoiceById = new Map(invoices.map((i) => [i.id, i]));
    const missingInvoiceIds = [...new Set(invoiceVoids.map((v) => v.manualInvoiceId!))].filter((id) => !invoiceById.has(id));
    if (missingInvoiceIds.length) {
      const voided = await prisma.manualInvoice.findMany({
        where: { id: { in: missingInvoiceIds }, ...VALID_INVOICE },
        select: invoiceSelect,
      });
      for (const i of voided) invoiceById.set(i.id, i);
    }

    // Nombres: productos, clientes y vendedores.
    const allSales = [...saleById.values()];
    const allInvoices = [...invoiceById.values()];
    const productIds = [...new Set(allSales.flatMap((s) => s.items.map((i) => i.productId)))];
    const customerIds = [...new Set([...allSales, ...allInvoices].map((d) => d.customerId).filter((id): id is string => !!id))];
    const userIds = [...new Set([...allSales.map((s) => s.sellerUserId), ...allInvoices.map((i) => i.createdByUserId)])];
    const [products, customers, users] = await Promise.all([
      productIds.length ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true, sku: true } }) : [],
      customerIds.length
        ? prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true, documentNumber: true } })
        : [],
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [],
    ]);
    const productById = new Map(products.map((p) => [p.id, p]));
    const customerById = new Map(customers.map((c) => [c.id, c]));
    const userName = new Map(users.map((u) => [u.id, u.fullName]));

    const base = (
      source: SalesLine["source"],
      documentId: string,
      date: Date,
      customerId: string | null,
      sellerId: string,
      externalSeller?: string | null
    ): Base => {
      const customer = customerId ? customerById.get(customerId) : undefined;
      return {
        date: bogotaDate(date),
        source,
        documentId,
        customerId: customer ? customer.id : null,
        customerName: customer?.name ?? null,
        customerDocument: customer?.documentNumber ?? null,
        // Facturas de Siigo: el vendedor de Siigo (no es usuario de Contapro).
        sellerId: externalSeller ? `ext:${externalSeller.toLowerCase()}` : sellerId,
        sellerName: externalSeller ?? userName.get(sellerId) ?? "Usuario eliminado",
      };
    };
    const posProduct = (productId: string) => {
      const p = productById.get(productId);
      return { productKey: productId, productName: p?.name ?? "Producto eliminado", sku: p?.sku ?? null };
    };
    const feProduct = (description: string) => ({ productKey: normalize(description), productName: description.trim(), sku: null });

    const lines: SalesLine[] = [];
    const posLine = (b: Base, item: (typeof sales)[number]["items"][number], factor: number, quantity: number) => {
      lines.push({
        ...b,
        ...posProduct(item.productId),
        quantity,
        subtotal: (Number(item.total) - Number(item.taxAmount)) * factor,
        tax: Number(item.taxAmount) * factor,
        total: Number(item.total) * factor,
      });
    };

    for (const sale of sales) {
      const b = base("POS", sale.id, sale.createdAt, sale.customerId, sale.sellerUserId);
      for (const item of sale.items) posLine(b, item, 1, Number(item.quantity));
    }
    for (const ret of returns) {
      const sale = saleById.get(ret.saleId);
      if (!sale) continue;
      const b = base("POS", `return:${sale.id}`, ret.createdAt, sale.customerId, sale.sellerUserId);
      for (const r of ret.items) {
        const item = sale.items.find((i) => i.id === r.saleItemId);
        const originalQty = Number(item?.quantity ?? 0);
        if (!item || originalQty <= 0) continue;
        posLine(b, item, -Number(r.quantity) / originalQty, -Number(r.quantity));
      }
    }
    for (const note of posNotes) {
      const sale = saleById.get(note.saleId!);
      const saleTotal = Number(sale?.total ?? 0);
      if (!sale || saleTotal <= 0) continue;
      const b = base("POS", `note:${sale.id}`, note.createdAt, sale.customerId, sale.sellerUserId);
      for (const item of sale.items) posLine(b, item, -Number(note.amount) / saleTotal, 0);
    }

    const invoiceLines = (inv: (typeof invoices)[number], documentId: string, date: Date, sign: 1 | -1) => {
      const b = base("FE", documentId, date, inv.customerId, inv.createdByUserId, inv.externalSellerName);
      for (const item of inv.items) {
        lines.push({
          ...b,
          ...feProduct(item.description),
          quantity: sign * Number(item.quantity),
          subtotal: sign * (Number(item.total) - Number(item.taxAmount)),
          tax: sign * Number(item.taxAmount),
          total: sign * Number(item.total),
        });
      }
    };
    for (const inv of invoices) invoiceLines(inv, inv.id, inv.issueDate, 1);
    for (const v of invoiceVoids) {
      const inv = invoiceById.get(v.manualInvoiceId!);
      if (inv) invoiceLines(inv, `void:${inv.id}`, v.createdAt, -1);
    }

    return lines;
  }
}
