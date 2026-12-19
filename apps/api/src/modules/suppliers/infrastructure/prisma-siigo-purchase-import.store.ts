import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import type { ImportedPurchaseData, ISiigoPurchaseImportStore, SiigoLedgerEntry } from "../domain/siigo-purchase-import.store";

export class PrismaSiigoPurchaseImportStore implements ISiigoPurchaseImportStore {
  async loadEntries(prefixes: string[]): Promise<SiigoLedgerEntry[]> {
    const entries = await prisma.journalEntry.findMany({
      where: { sourceType: "SiigoImport", status: "POSTED", OR: prefixes.map((p) => ({ sourceId: { startsWith: `${p}-` } })) },
      select: { id: true, sourceId: true, branchId: true, date: true, lines: { select: { accountId: true, debit: true, credit: true, description: true, thirdPartyType: true, thirdPartyId: true } } },
    });
    const accountIds = [...new Set(entries.flatMap((e) => e.lines.map((l) => l.accountId)))];
    const ids = (type: string) => [...new Set(entries.flatMap((e) => e.lines.filter((l) => l.thirdPartyType === type).map((l) => l.thirdPartyId!)))];
    const [accounts, suppliers, employees, customers] = await Promise.all([
      prisma.chartOfAccounts.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true } }),
      prisma.supplier.findMany({ where: { id: { in: ids("Supplier") } }, select: { id: true, nit: true, name: true } }),
      prisma.employee.findMany({ where: { id: { in: ids("Employee") } }, select: { id: true, documentNumber: true, firstName: true, lastName: true } }),
      prisma.customer.findMany({ where: { id: { in: ids("Customer") } }, select: { id: true, documentNumber: true, name: true } }),
    ]);
    const code = new Map(accounts.map((a) => [a.id, a.code]));
    const party = new Map<string, { document: string; name: string }>([
      ...suppliers.map((s) => [`Supplier:${s.id}`, { document: s.nit, name: s.name }] as const),
      ...employees.map((e) => [`Employee:${e.id}`, { document: e.documentNumber, name: `${e.firstName} ${e.lastName}`.trim() }] as const),
      ...customers.map((c) => [`Customer:${c.id}`, { document: c.documentNumber, name: c.name }] as const),
    ]);
    // Comprobantes importados sin sucursal: la compra queda en la sucursal principal.
    const mainBranch = await prisma.branch.findFirst({ orderBy: [{ isMain: "desc" }], select: { id: true } });
    return entries.map((e) => ({
      journalEntryId: e.id,
      reference: e.sourceId!,
      branchId: e.branchId ?? mainBranch?.id ?? "",
      date: e.date,
      lines: e.lines.map((l) => {
        const p = l.thirdPartyType && l.thirdPartyId ? party.get(`${l.thirdPartyType}:${l.thirdPartyId}`) : undefined;
        return {
          accountId: l.accountId,
          accountCode: code.get(l.accountId) ?? "",
          debit: Number(l.debit),
          credit: Number(l.credit),
          description: l.description,
          thirdParty: p ? { type: l.thirdPartyType!, id: l.thirdPartyId!, ...p } : null,
        };
      }),
    }));
  }

  async existingPurchaseNumbers(): Promise<Set<string>> {
    const rows = await prisma.purchase.findMany({ where: { externalNumber: { not: null } }, select: { externalNumber: true } });
    return new Set(rows.map((r) => r.externalNumber!));
  }

  async createImported(d: ImportedPurchaseData, userId: string): Promise<void> {
    const companyId = getTenantContext().companyId;
    const paid = Math.round(d.payments.reduce((s, p) => s + p.amount, 0) * 100) / 100;
    const balance = Math.max(0, Math.round((d.payable - paid) * 100) / 100);
    await prisma.$transaction(async (tx) => {
      const purchase = await tx.purchase.create({
        data: {
          companyId,
          branchId: d.branchId,
          supplierId: d.supplierId,
          invoiceNumber: d.invoiceNumber,
          subtotal: d.subtotal,
          taxTotal: d.taxTotal,
          total: d.total,
          retentionTotal: d.retentionTotal,
          createdAt: d.date,
          journalEntryId: d.journalEntryId,
          importedFrom: "SIIGO",
          externalNumber: d.externalNumber,
        },
      });
      await tx.accountPayable.create({
        data: {
          companyId,
          supplierId: d.supplierId,
          purchaseId: purchase.id,
          amount: d.payable,
          balance,
          dueDate: d.dueDate,
          status: balance === 0 ? "PAID" : paid > 0 ? "PARTIAL" : "PENDING",
          payableAccountId: d.payableAccountId,
          payments: {
            create: d.payments.map((p) => ({
              amount: p.amount,
              method: p.method,
              paidAt: p.paidAt,
              createdByUserId: userId,
              externalNumber: p.externalNumber,
              journalEntryId: p.journalEntryId,
            })),
          },
        },
      });
    });
  }
}
