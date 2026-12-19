import { prisma } from "../../../shared/prisma/prisma-client";
import { providerDocumentNumber } from "../../electronic-invoicing/infrastructure/prisma-electronic-invoice.repository";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import type {
  CreateManualInvoiceData,
  IManualInvoiceRepository,
  ManualInvoicePaymentMethod,
  ManualInvoiceRecord,
} from "../domain/manual-invoice.repository";

export class PrismaManualInvoiceRepository implements IManualInvoiceRepository {
  async create(data: CreateManualInvoiceData): Promise<ManualInvoiceRecord> {
    // companyId explicito (tenant.extension.ts solo auto-inyecta si el llamador no lo trae) --
    // items se crean anidados en la misma llamada, mismo patron que PrismaQuoteRepository.create.
    const companyId = getTenantContext().companyId;
    const row = await prisma.manualInvoice.create({
      data: {
        companyId,
        branchId: data.branchId,
        customerId: data.customerId,
        createdByUserId: data.createdByUserId,
        issueDate: data.issueDate,
        subtotal: data.subtotal,
        taxTotal: data.taxTotal,
        total: data.total,
        dueDate: data.dueDate ?? null,
        paymentForm: data.paymentForm,
        paymentMethod: data.paymentMethod ?? null,
        observation: data.observation ?? null,
        items: { create: data.items },
      },
      include: { items: true },
    });
    return toRecord(row);
  }

  async setJournalEntryId(id: string, journalEntryId: string): Promise<void> {
    await prisma.manualInvoice.updateMany({ where: { id, companyId: getTenantContext().companyId }, data: { journalEntryId } });
  }

  async findByIdOrThrow(id: string): Promise<ManualInvoiceRecord> {
    const row = await prisma.manualInvoice.findFirst({ where: { id }, include: { items: true } });
    if (!row) throw new NotFoundError("ManualInvoice", id);
    return toRecord(row);
  }

  async list(): Promise<ManualInvoiceRecord[]> {
    const rows = await prisma.manualInvoice.findMany({
      include: { items: true, electronicInvoice: { select: { fullNumber: true, status: true, rejectionReason: true, dianResponseXml: true } } },
      // Por fecha de la factura: el historial importado de Siigo se crea hoy pero es de otros anos.
      orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }],
      take: 3000,
    });
    // Nota credito de anulacion (VoidManualInvoiceUseCase): CreditNote no tiene relacion Prisma con la factura.
    const notes = await prisma.creditNote.findMany({
      where: { manualInvoiceId: { in: rows.map((r) => r.id) } },
      select: { manualInvoiceId: true, electronicCreditNote: { select: { fullNumber: true, status: true } } },
    });
    const noteByInvoice = new Map(notes.map((n) => [n.manualInvoiceId, n.electronicCreditNote]));
    return rows.map((row) => {
      const voided = noteByInvoice.has(row.id);
      const electronicNote = noteByInvoice.get(row.id) ?? null;
      return {
        ...toRecord(row),
        // Con Factus el numero legal es el que asigna Factus al aceptar (puede no coincidir con el
        // consecutivo interno si hubo rechazos): se muestra ese cuando existe.
        electronic: row.electronicInvoice
          ? {
              fullNumber: providerDocumentNumber(row.electronicInvoice.dianResponseXml) ?? row.electronicInvoice.fullNumber,
              status: row.electronicInvoice.status,
              rejectionReason: row.electronicInvoice.rejectionReason,
            }
          : null,
        voidNote: voided ? { fullNumber: electronicNote?.fullNumber ?? null, status: electronicNote?.status ?? null } : null,
      };
    });
  }
}

function toRecord(row: {
  id: string;
  branchId: string;
  customerId: string | null;
  createdByUserId: string;
  issueDate: Date;
  subtotal: unknown;
  taxTotal: unknown;
  total: unknown;
  cufe: string | null;
  invoiceXmlUrl: string | null;
  createdAt: Date;
  dueDate: Date | null;
  journalEntryId: string | null;
  paymentForm: string | null;
  paymentMethod: string | null;
  observation: string | null;
  importedFrom?: string | null;
  externalNumber?: string | null;
  dianNumber?: string | null;
  externalSellerName?: string | null;
  importedDianStatus?: string | null;
  items: Array<{
    id: string;
    description: string;
    quantity: unknown;
    unitPrice: unknown;
    taxPercent: unknown;
    taxType: string;
    taxAmount: unknown;
    total: unknown;
  }>;
}): ManualInvoiceRecord {
  return {
    id: row.id,
    branchId: row.branchId,
    customerId: row.customerId,
    createdByUserId: row.createdByUserId,
    issueDate: row.issueDate,
    subtotal: Number(row.subtotal),
    taxTotal: Number(row.taxTotal),
    total: Number(row.total),
    cufe: row.cufe,
    invoiceXmlUrl: row.invoiceXmlUrl,
    createdAt: row.createdAt,
    dueDate: row.dueDate,
    journalEntryId: row.journalEntryId,
    paymentForm: row.paymentForm === "CASH" || row.paymentForm === "CREDIT" ? row.paymentForm : row.customerId ? "CREDIT" : "CASH",
    paymentMethod: (row.paymentMethod as ManualInvoicePaymentMethod | null) ?? null,
    observation: row.observation,
    imported: row.importedFrom
      ? {
          from: row.importedFrom,
          number: row.externalNumber ?? "",
          dianNumber: row.dianNumber ?? null,
          sellerName: row.externalSellerName ?? null,
          dianStatus: row.importedDianStatus ?? null,
        }
      : null,
    items: row.items.map((item) => ({
      id: item.id,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      taxPercent: Number(item.taxPercent),
      taxType: item.taxType,
      taxAmount: Number(item.taxAmount),
      total: Number(item.total),
    })),
  };
}
