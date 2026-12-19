import { describe, expect, it } from "vitest";
import { buildReceivablesAsOf, type ReceivableHistory } from "./receivables-as-of";

const d = (s: string) => new Date(`${s}T12:00:00-05:00`);
const cutoff = new Date("2026-11-30T23:59:59.999-05:00");
const base = { customerId: "c1", status: "PARTIAL", amount: 1000 };

describe("buildReceivablesAsOf", () => {
  it("rebuilds the balance at the cut-off from payments up to that day", () => {
    const rows = buildReceivablesAsOf(cutoff, [
      {
        ...base,
        id: "a",
        documentLabel: "FV-1",
        issueDate: d("2026-10-01"),
        dueDate: d("2026-10-31"),
        payments: [
          { amount: 300, paidAt: d("2026-11-15"), status: "REGISTERED", method: "CASH" },
          { amount: 50, paidAt: d("2026-11-20"), status: "REGISTERED", method: "ADJUSTMENT" },
          { amount: 200, paidAt: d("2026-12-05"), status: "REGISTERED", method: "CASH" },
          { amount: 400, paidAt: d("2026-11-10"), status: "FAILED", method: "WOMPI" },
        ],
      },
    ]);
    expect(rows).toEqual([expect.objectContaining({ id: "a", paid: 350, balance: 650, daysOverdue: 30, dueDate: "2026-10-31" })]);
  });

  it("skips invoices issued after the cut-off, cancelled ones and those already paid then", () => {
    const h = (id: string, extra: Partial<ReceivableHistory>): ReceivableHistory => ({ ...base, id, documentLabel: id, issueDate: d("2026-11-01"), dueDate: d("2026-12-01"), payments: [], ...extra });
    const rows = buildReceivablesAsOf(cutoff, [
      h("later", { issueDate: d("2026-12-01") }),
      h("cancelled", { status: "CANCELLED" }),
      h("paid", { payments: [{ amount: 1000, paidAt: d("2026-11-29"), status: "REGISTERED", method: "TRANSFER" }] }),
      h("current", {}),
    ]);
    expect(rows.map((r) => [r.id, r.daysOverdue])).toEqual([["current", 0]]);
  });
});
