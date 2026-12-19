import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import type { ImportedInvoiceData, ISiigoInvoiceImportStore } from "../domain/siigo-invoice-import.store";

const SIIGO_IMPORT_SOURCE = "SiigoImport";

export class PrismaSiigoInvoiceImportStore implements ISiigoInvoiceImportStore {
  async existingExternalNumbers(references: string[]): Promise<Set<string>> {
    const rows = await prisma.manualInvoice.findMany({ where: { externalNumber: { in: references } }, select: { externalNumber: true } });
    return new Set(rows.map((r) => r.externalNumber!));
  }

  async journalEntryIdsByReference(references: string[]): Promise<Map<string, string>> {
    const rows = await prisma.journalEntry.findMany({
      where: { sourceType: SIIGO_IMPORT_SOURCE, sourceId: { in: references }, status: "POSTED" },
      select: { id: true, sourceId: true },
    });
    return new Map(rows.map((r) => [r.sourceId!.toUpperCase(), r.id]));
  }

  async createImported(data: ImportedInvoiceData): Promise<void> {
    const { items, ...invoice } = data;
    await prisma.manualInvoice.create({
      data: {
        ...invoice,
        companyId: getTenantContext().companyId,
        createdAt: data.issueDate,
        importedFrom: "SIIGO",
        items: { create: items },
      },
    });
  }
}
