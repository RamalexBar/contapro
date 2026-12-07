import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { ConflictError } from "../../../shared/errors/app-error";
import type {
  ApplyThirdPartyInvoiceResultInput,
  ElectronicInvoiceRecord,
  ElectronicInvoiceWithXml,
  GenerateElectronicInvoiceData,
  IElectronicInvoiceRepository,
  SourceBillingInfo,
} from "../domain/electronic-invoice.repository";
import type {
  ElectronicDocumentAwaitingStatus,
  ElectronicDocumentPendingSubmission,
} from "../domain/electronic-document-submission.repository";
import { claimNextDocumentNumber } from "../application/numbering-claim";

/** Numero legal que asigno el proveedor tecnologico (data.number de su respuesta), si la hubo. */
export function providerDocumentNumber(rawResponse: string | null): string | null {
  if (!rawResponse || !rawResponse.trimStart().startsWith("{")) return null;
  try {
    const n = (JSON.parse(rawResponse) as { data?: { number?: unknown } }).data?.number;
    return typeof n === "string" && n ? n : null;
  } catch {
    return null;
  }
}

function toRecord(row: {
  id: string;
  saleId: string | null;
  manualInvoiceId: string | null;
  branchId: string;
  prefix: string;
  number: number;
  fullNumber: string;
  cufe: string;
  issueDate: Date;
  status: string;
  createdAt: Date;
}, resolutionNumber: string): ElectronicInvoiceRecord {
  return {
    id: row.id,
    saleId: row.saleId,
    manualInvoiceId: row.manualInvoiceId,
    branchId: row.branchId,
    prefix: row.prefix,
    number: row.number,
    fullNumber: row.fullNumber,
    resolutionNumber,
    cufe: row.cufe,
    issueDate: row.issueDate,
    status: row.status,
    createdAt: row.createdAt,
  };
}

export class PrismaElectronicInvoiceRepository implements IElectronicInvoiceRepository {
  async claimNumberAndGenerate(
    data: GenerateElectronicInvoiceData,
    build: (fullNumber: string, prefix: string, number: number) => { cufe: string; xmlContent: string }
  ): Promise<ElectronicInvoiceRecord> {
    const companyId = getTenantContext().companyId;
    const now = new Date();

    const row = await prisma.$transaction(async (tx) => {
      // Prefiere una resolucion especifica de la sucursal sobre una "toda la empresa"
      // (branchId null); dentro de cada grupo, la mas reciente por si hay varias vigentes.
      const resolution = await tx.invoiceNumberingResolution.findFirst({
        where: {
          companyId,
          documentType: "FACTURA_VENTA",
          isActive: true,
          validFrom: { lte: now },
          validUntil: { gte: now },
          OR: [{ branchId: data.branchId }, { branchId: null }],
        },
        orderBy: [{ branchId: "desc" }, { createdAt: "desc" }],
      });

      if (!resolution) {
        throw new ConflictError("No hay una resolucion de numeracion DIAN vigente para esta sucursal");
      }

      const { number, fullNumber } = await claimNextDocumentNumber(tx, resolution);

      const { cufe, xmlContent } = build(fullNumber, resolution.prefix, number);

      const invoice = await tx.electronicInvoice.create({
        data: {
          companyId,
          branchId: data.branchId,
          ...(data.source.type === "sale" ? { saleId: data.source.saleId } : { manualInvoiceId: data.source.manualInvoiceId }),
          numberingResolutionId: resolution.id,
          prefix: resolution.prefix,
          number,
          fullNumber,
          cufe,
          issueDate: data.issueDate,
          customerDocumentType: data.customerDocumentType,
          customerDocumentNumber: data.customerDocumentNumber,
          customerName: data.customerName,
          subtotal: data.subtotal,
          taxTotal: data.taxTotal,
          total: data.total,
          environment: data.environment,
          xmlContent,
        },
      });

      // updateMany (no update): Sale/ManualInvoice.update({where:{id}}) por si solo no queda
      // scoped al tenant (ver tenant.extension.ts) -- companyId ya esta disponible arriba, se
      // agrega al where.
      if (data.source.type === "sale") {
        await tx.sale.updateMany({
          where: { id: data.source.saleId, companyId },
          data: { cufe, invoiceXmlUrl: `/api/electronic-invoicing/sales/${data.source.saleId}/xml` },
        });
      } else {
        await tx.manualInvoice.updateMany({
          where: { id: data.source.manualInvoiceId, companyId },
          data: { cufe, invoiceXmlUrl: `/api/electronic-invoicing/manual-invoices/${data.source.manualInvoiceId}/xml` },
        });
      }

      return { invoice, resolutionNumber: resolution.resolutionNumber };
    });

    return toRecord(row.invoice, row.resolutionNumber);
  }

  async findBySaleId(saleId: string): Promise<ElectronicInvoiceWithXml | null> {
    const row = await prisma.electronicInvoice.findFirst({ where: { saleId }, include: { numberingResolution: true } });
    if (!row) return null;
    return {
      ...toRecord(row, row.numberingResolution.resolutionNumber),
      xmlContent: row.xmlContent,
      signedXmlContent: row.signedXmlContent,
      dianTrackingId: row.dianTrackingId,
      rejectionReason: row.rejectionReason,
      providerNumber: providerDocumentNumber(row.dianResponseXml),
    };
  }

  async findSourceBillingInfo(invoice: { saleId: string | null; manualInvoiceId: string | null }): Promise<SourceBillingInfo> {
    if (invoice.saleId) {
      const sale = await prisma.sale.findFirst({
        where: { id: invoice.saleId },
        select: {
          customerId: true,
          payments: { select: { method: true, amount: true } },
          withholdings: { select: { ratePercent: true, withholdingConcept: { select: { type: true } } } },
        },
      });
      const receivable = await prisma.accountReceivable.findFirst({ where: { saleId: invoice.saleId }, select: { dueDate: true } });
      return {
        customerId: sale?.customerId ?? null,
        payments: (sale?.payments ?? []).map((p) => ({ method: p.method, amount: Number(p.amount) })),
        dueDate: receivable?.dueDate ?? null,
        withholdings: (sale?.withholdings ?? []).map((w) => ({ type: w.withholdingConcept.type, ratePercent: Number(w.ratePercent) })),
      };
    }
    if (invoice.manualInvoiceId) {
      const manual = await prisma.manualInvoice.findFirst({
        where: { id: invoice.manualInvoiceId },
        select: { customerId: true, total: true, dueDate: true, paymentForm: true, paymentMethod: true, observation: true },
      });
      // Mismo criterio que CreateManualInvoiceUseCase: sin forma de pago guardada (facturas anteriores) no se informan pagos.
      const total = Number(manual?.total ?? 0);
      const payments =
        manual?.paymentForm === "CREDIT"
          ? [{ method: "CREDIT", amount: total }]
          : manual?.paymentForm === "CASH" && manual.paymentMethod
            ? [{ method: manual.paymentMethod, amount: total }]
            : [];
      return { customerId: manual?.customerId ?? null, payments, dueDate: manual?.dueDate ?? null, withholdings: [], observation: manual?.observation ?? null };
    }
    return { customerId: null, payments: [], dueDate: null, withholdings: [] };
  }

  async findByManualInvoiceId(manualInvoiceId: string): Promise<ElectronicInvoiceWithXml | null> {
    const row = await prisma.electronicInvoice.findFirst({
      where: { manualInvoiceId },
      include: {
        numberingResolution: true,
        manualInvoice: { select: { customerId: true, paymentForm: true, paymentMethod: true, dueDate: true, observation: true } },
      },
    });
    if (!row) return null;
    const manual = row.manualInvoice;
    return {
      ...toRecord(row, row.numberingResolution.resolutionNumber),
      xmlContent: row.xmlContent,
      signedXmlContent: row.signedXmlContent,
      dianTrackingId: row.dianTrackingId,
      rejectionReason: row.rejectionReason,
      providerNumber: providerDocumentNumber(row.dianResponseXml),
      manualBilling: manual
        ? {
            paymentForm: manual.paymentForm === "CASH" || manual.paymentForm === "CREDIT" ? manual.paymentForm : manual.customerId ? "CREDIT" : "CASH",
            paymentMethod: manual.paymentMethod,
            dueDate: manual.dueDate,
            observation: manual.observation,
          }
        : null,
    };
  }

  // updateMany (no update): ElectronicInvoice.update({where:{id}}) por si solo no queda scoped
  // al tenant. Estos 4 metodos siempre corren con TenantContext disponible (via request HTTP o
  // via el contexto sintetico por empresa que establece dian-submission-poller.ts), asi que
  // getTenantContext() nunca lanza aqui.
  async markSigned(id: string, signedXmlContent: string): Promise<void> {
    const companyId = getTenantContext().companyId;
    await prisma.electronicInvoice.updateMany({
      where: { id, companyId },
      data: { signedXmlContent, status: "PENDING_SUBMISSION" },
    });
  }

  async markSubmitted(id: string, trackingId: string): Promise<void> {
    const companyId = getTenantContext().companyId;
    await prisma.electronicInvoice.updateMany({
      where: { id, companyId },
      data: { dianTrackingId: trackingId, submittedAt: new Date() },
    });
  }

  async markAccepted(id: string, responseXml: string): Promise<void> {
    const companyId = getTenantContext().companyId;
    await prisma.electronicInvoice.updateMany({
      where: { id, companyId },
      data: { status: "ACCEPTED", dianResponseXml: responseXml, respondedAt: new Date() },
    });
  }

  async markRejected(id: string, responseXml: string, reason: string): Promise<void> {
    const companyId = getTenantContext().companyId;
    await prisma.electronicInvoice.updateMany({
      where: { id, companyId },
      data: { status: "REJECTED", dianResponseXml: responseXml, rejectionReason: reason, respondedAt: new Date() },
    });
  }

  async renameManualInvoiceItems(manualInvoiceId: string, fixes: Array<{ from: string; to: string }>): Promise<void> {
    // ManualInvoiceItem no tiene companyId: se confirma primero que la factura es del tenant.
    const invoice = await prisma.manualInvoice.findFirst({ where: { id: manualInvoiceId }, select: { id: true } });
    if (!invoice) return;
    for (const fix of fixes) {
      await prisma.manualInvoiceItem.updateMany({ where: { manualInvoiceId, description: fix.from }, data: { description: fix.to } });
    }
  }

  async applyThirdPartySubmissionResult(id: string, result: ApplyThirdPartyInvoiceResultInput): Promise<void> {
    const companyId = getTenantContext().companyId;
    const now = new Date();
    if (result.status === "ACCEPTED") {
      await prisma.electronicInvoice.updateMany({
        where: { id, companyId },
        data: {
          status: "ACCEPTED",
          cufe: result.cufe,
          xmlContent: result.signedXmlContent,
          signedXmlContent: result.signedXmlContent,
          dianResponseXml: result.rawResponse,
          // Un reenvio aceptado no debe seguir mostrando el motivo del rechazo anterior.
          rejectionReason: null,
          submittedAt: now,
          respondedAt: now,
        },
      });
      // El CUFE local generado en claimNumberAndGenerate era provisional -- Sale.cufe/
      // ManualInvoice.cufe debe reflejar el CUFE real que autorizo la DIAN via el proveedor (ver
      // aviso en el use-case).
      const invoice = await prisma.electronicInvoice.findFirst({
        where: { id, companyId },
        select: { saleId: true, manualInvoiceId: true },
      });
      if (invoice?.saleId) {
        await prisma.sale.updateMany({ where: { id: invoice.saleId, companyId }, data: { cufe: result.cufe } });
      } else if (invoice?.manualInvoiceId) {
        await prisma.manualInvoice.updateMany({ where: { id: invoice.manualInvoiceId, companyId }, data: { cufe: result.cufe } });
      }
      return;
    }

    await prisma.electronicInvoice.updateMany({
      where: { id, companyId },
      data: {
        status: "REJECTED",
        dianResponseXml: result.rawResponse,
        rejectionReason: result.rejectionReason ?? "Rechazado por el proveedor (sin motivo especificado)",
        submittedAt: now,
        respondedAt: now,
      },
    });
  }

  async findPendingSubmission(limit: number): Promise<ElectronicDocumentPendingSubmission[]> {
    const rows = await prisma.electronicInvoice.findMany({
      where: { status: "PENDING_SUBMISSION", dianTrackingId: null },
      take: limit,
      orderBy: { createdAt: "asc" },
    });
    return rows.map((row) => ({
      id: row.id,
      sourceEntityId: (row.saleId ?? row.manualInvoiceId) as string,
      sourceEntityType: row.saleId ? "Sale" : "ManualInvoice",
      fullNumber: row.fullNumber,
      status: row.status,
      signedXmlContent: row.signedXmlContent,
    }));
  }

  async findAwaitingStatus(limit: number): Promise<ElectronicDocumentAwaitingStatus[]> {
    const rows = await prisma.electronicInvoice.findMany({
      where: { status: "PENDING_SUBMISSION", dianTrackingId: { not: null } },
      take: limit,
      orderBy: { submittedAt: "asc" },
    });
    return rows.map((row) => ({
      id: row.id,
      sourceEntityId: (row.saleId ?? row.manualInvoiceId) as string,
      sourceEntityType: row.saleId ? "Sale" : "ManualInvoice",
      fullNumber: row.fullNumber,
      status: row.status,
      dianTrackingId: row.dianTrackingId as string,
    }));
  }
}
