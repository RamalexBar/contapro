import { describe, expect, it } from "vitest";
import { tenantStorage } from "../../../shared/context/request-context";
import type { CreateRemissionData, IRemissionRepository, IRemissionStockIssuer, RemissionRecord } from "../domain/remission.repository";
import { RemissionUseCases } from "./remission.use-cases";

class FakeRepo implements IRemissionRepository {
  rows: RemissionRecord[] = [];
  async create(d: CreateRemissionData) {
    const r: RemissionRecord = { ...d, number: this.rows.length + 1, customerName: "Ana", customerDocument: "1", status: "PENDING", manualInvoiceId: null, createdAt: new Date(), items: d.items.map((i, n) => ({ ...i, id: `i${n}` })) };
    this.rows.push(r);
    return r;
  }
  async list() {
    return this.rows;
  }
  async findByIdOrThrow(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new Error("not found");
    return r;
  }
  async markInvoiced(id: string, invoiceId: string) {
    const r = await this.findByIdOrThrow(id);
    if (r.status !== "PENDING") return false;
    Object.assign(r, { status: "INVOICED", manualInvoiceId: invoiceId });
    return true;
  }
  async markCancelled(id: string) {
    const r = await this.findByIdOrThrow(id);
    if (r.status !== "PENDING") return false;
    r.status = "CANCELLED";
    return true;
  }
}

function setup(opts: { failStock?: boolean } = {}) {
  const repo = new FakeRepo();
  const moves: { direction: string; lines: { productId: string; quantity: number; unitCost?: number }[] }[] = [];
  const stock: IRemissionStockIssuer = {
    issue: async (p) => {
      if (opts.failStock) throw new Error("No hay existencias suficientes");
      moves.push({ direction: p.direction, lines: p.lines });
      const unitCosts = p.lines.map((l) => l.unitCost ?? 1000);
      return { unitCosts, totalCost: p.lines.reduce((s, l, i) => s + l.quantity * unitCosts[i]!, 0) };
    },
  };
  const entries: { kind: string; amount: number }[] = [];
  const post = { execute: async (e: { kind: string; amount: number }) => (entries.push(e), null) };
  const audits: string[] = [];
  const audit = { record: async (a: { action: string }) => void audits.push(a.action) };
  const customers = { findByIdOrThrow: async (id: string) => ({ id }) };
  const useCases = new RemissionUseCases(repo, customers, stock, post as any, audit as any);
  return { useCases, repo, moves, entries, audits };
}

const run = <T>(fn: () => Promise<T>) => tenantStorage.run({ companyId: "c1", userId: "u1", branchId: null } as any, fn);
const input = {
  branchId: "b1",
  customerId: "cust",
  date: new Date("2026-12-18T17:00:00Z"),
  items: [
    { productId: "p1", description: "Silla", quantity: 2, unitPrice: 50000, taxPercent: 19 },
    { description: "Transporte", quantity: 1, unitPrice: 10000, taxPercent: 0 },
  ],
};

describe("RemissionUseCases", () => {
  it("creates RM-1, issues only product lines from stock and posts cost of sales", async () => {
    const { useCases, moves, entries, audits } = setup();
    const r = await run(() => useCases.create(input));
    expect(r).toMatchObject({ number: 1, subtotal: 110000, taxTotal: 19000, total: 129000, costTotal: 2000, status: "PENDING" });
    expect(r.items.map((i) => i.unitCost)).toEqual([1000, 0]);
    expect(moves).toEqual([{ direction: "OUT", lines: [{ productId: "p1", quantity: 2 }] }]);
    expect(entries).toEqual([expect.objectContaining({ kind: "COST_OF_SALES", amount: 2000 })]);
    expect(audits).toEqual(["REMISSION_CREATED"]);
  });

  it("does not save the remission when stock is insufficient", async () => {
    const { useCases, repo, entries } = setup({ failStock: true });
    await expect(run(() => useCases.create(input))).rejects.toThrow(/existencias/);
    expect(repo.rows).toHaveLength(0);
    expect(entries).toHaveLength(0);
  });

  it("cancel returns the goods at the same cost and reverses the entry; only while pending", async () => {
    const { useCases, moves, entries } = setup();
    const r = await run(() => useCases.create(input));
    const cancelled = await run(() => useCases.cancel(r.id));
    expect(cancelled.status).toBe("CANCELLED");
    expect(moves[1]).toEqual({ direction: "IN", lines: [{ productId: "p1", quantity: 2, unitCost: 1000 }] });
    expect(entries[1]).toMatchObject({ kind: "COST_OF_SALES_RETURN", amount: 2000 });
    await expect(run(() => useCases.cancel(r.id))).rejects.toThrow(/ya está anulada/);
  });

  it("invoicing marks it once; an invoiced remission cannot be cancelled", async () => {
    const { useCases } = setup();
    const r = await run(() => useCases.create(input));
    await run(() => useCases.markInvoiced(r.id, "inv-1"));
    await expect(run(() => useCases.assertInvoiceable(r.id))).rejects.toThrow(/ya no está pendiente/);
    await expect(run(() => useCases.cancel(r.id))).rejects.toThrow(/nota crédito/);
  });
});
