import type { SendInvoiceEmailUseCase } from "../application/use-cases/send-invoice-email.use-case";
import type { NextFunction, Request, Response } from "express";
import type { CreateNumberingResolutionUseCase } from "../application/use-cases/create-numbering-resolution.use-case";
import type { ListNumberingResolutionsUseCase } from "../application/use-cases/list-numbering-resolutions.use-case";
import type { GetElectronicInvoiceUseCase } from "../application/use-cases/get-electronic-invoice.use-case";
import type { ResubmitElectronicInvoiceUseCase } from "../application/use-cases/resubmit-electronic-invoice.use-case";
import type { GetElectronicCreditNoteUseCase } from "../application/use-cases/get-electronic-credit-note.use-case";
import type { ResubmitElectronicCreditNoteUseCase } from "../application/use-cases/resubmit-electronic-credit-note.use-case";
import type { GetElectronicDebitNoteUseCase } from "../application/use-cases/get-electronic-debit-note.use-case";
import type { ResubmitElectronicDebitNoteUseCase } from "../application/use-cases/resubmit-electronic-debit-note.use-case";
import type { GetElectronicSupportDocumentUseCase } from "../application/use-cases/get-electronic-support-document.use-case";
import type { ResubmitElectronicSupportDocumentUseCase } from "../application/use-cases/resubmit-electronic-support-document.use-case";
import type { GetElectronicPayrollUseCase } from "../application/use-cases/get-electronic-payroll.use-case";
import type { ResubmitElectronicPayrollUseCase } from "../application/use-cases/resubmit-electronic-payroll.use-case";
import type { DeleteElectronicPayrollUseCase } from "../application/use-cases/delete-electronic-payroll.use-case";
import { z } from "zod";
import type { SetElectronicInvoicingProviderUseCase } from "../application/use-cases/set-electronic-invoicing-provider.use-case";
import type { GetElectronicInvoicingProviderSettingsUseCase } from "../application/use-cases/get-electronic-invoicing-provider-settings.use-case";
import type { GetElectronicDocumentUsageUseCase } from "../application/use-cases/get-electronic-document-usage.use-case";
import { renderPayrollPdf } from "../../../shared/pdf/payroll-pdf-renderer";
import { mapPayrollToPayrollPdfData } from "../application/payroll-ride-mapper";
import {
  findResolutionForFullNumber,
  mapInvoiceToRideData,
  mapManualPreviewToRideData,
  mapNoteToRideData,
  mapPayrollToRideData,
  mapSupportDocumentToRideData,
} from "../application/ride-data-mapper";
import { mapSaleToReceiptData, type RideCompanyInfo, type RideDocumentData, type RideResolutionInfo } from "../application/ride-data-mapper";
import { NotFoundError } from "../../../shared/errors/app-error";
import { prisma } from "../../../shared/prisma/prisma-client";
import { renderRidePdf, renderThermalReceiptPdf } from "../infrastructure/pdfkit-ride-renderer";
import type { SendInvoiceWhatsAppUseCase } from "../application/use-cases/send-invoice-whatsapp.use-case";
import type { ISaleRepository } from "../../pos/sale/domain/sale.repository";
import type { IWhatsAppDeliveryLogRepository } from "../../whatsapp/domain/whatsapp-delivery-log.repository";
import type { ICompanyReader } from "../domain/company-reader.repository";
import type { DianDocumentType, IInvoiceNumberingResolutionRepository } from "../domain/invoice-numbering-resolution.repository";
import { getTenantContext } from "../../../shared/context/request-context";
import { createNumberingResolutionSchema, previewManualInvoiceSchema, resubmitManualInvoiceSchema, sendInvoiceEmailSchema, setElectronicInvoicingProviderSchema } from "./electronic-invoicing.validators";

export class ElectronicInvoicingController {
  constructor(
    private readonly createResolutionUseCase: CreateNumberingResolutionUseCase,
    private readonly listResolutionsUseCase: ListNumberingResolutionsUseCase,
    private readonly getInvoiceUseCase: GetElectronicInvoiceUseCase,
    private readonly resubmitUseCase: ResubmitElectronicInvoiceUseCase,
    private readonly getCreditNoteUseCase: GetElectronicCreditNoteUseCase,
    private readonly resubmitCreditNoteUseCase: ResubmitElectronicCreditNoteUseCase,
    private readonly getDebitNoteUseCase: GetElectronicDebitNoteUseCase,
    private readonly resubmitDebitNoteUseCase: ResubmitElectronicDebitNoteUseCase,
    private readonly getSupportDocumentUseCase: GetElectronicSupportDocumentUseCase,
    private readonly resubmitSupportDocumentUseCase: ResubmitElectronicSupportDocumentUseCase,
    private readonly getPayrollUseCase: GetElectronicPayrollUseCase,
    private readonly resubmitPayrollUseCase: ResubmitElectronicPayrollUseCase,
    private readonly sendInvoiceWhatsAppUseCase: SendInvoiceWhatsAppUseCase,
    private readonly saleRepo: ISaleRepository,
    private readonly whatsAppDeliveryLogRepo: IWhatsAppDeliveryLogRepository,
    private readonly setProviderUseCase: SetElectronicInvoicingProviderUseCase,
    private readonly getProviderSettingsUseCase: GetElectronicInvoicingProviderSettingsUseCase,
    private readonly getDocumentUsageUseCase: GetElectronicDocumentUsageUseCase,
    private readonly companyReader: ICompanyReader,
    private readonly numberingResolutionRepo: IInvoiceNumberingResolutionRepository,
    private readonly deletePayrollUseCase: DeleteElectronicPayrollUseCase,
    private readonly sendInvoiceEmailUseCase: SendInvoiceEmailUseCase
  ) {}

  getProviderSettings = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getProviderSettingsUseCase.execute());
    } catch (err) {
      next(err);
    }
  };

  getDocumentUsage = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getDocumentUsageUseCase.execute());
    } catch (err) {
      next(err);
    }
  };

  setProviderSettings = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = setElectronicInvoicingProviderSchema.parse(req.body);
      await this.setProviderUseCase.execute(body);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  createResolution = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createNumberingResolutionSchema.parse(req.body);
      res.status(201).json(await this.createResolutionUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  listResolutions = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listResolutionsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  getBySale = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "sale", id: req.params.saleId });
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = invoice;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlBySale = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "sale", id: req.params.saleId });
      res.type("application/xml").send(invoice.signedXmlContent ?? invoice.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  resubmit = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.resubmitUseCase.execute({ type: "sale", id: req.params.saleId });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  // ---- Factura manual (modules/manual-invoicing, sin POS/producto) -- mismos handlers que
  // arriba, misma entidad ElectronicInvoice, discriminador "manual" en vez de "sale". ----

  getByManualInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "manual", id: req.params.manualInvoiceId });
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = invoice;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlByManualInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "manual", id: req.params.manualInvoiceId });
      res.type("application/xml").send(invoice.signedXmlContent ?? invoice.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  emailManualInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = sendInvoiceEmailSchema.parse(req.body);
      res.json(await this.sendInvoiceEmailUseCase.execute({ invoice: { type: "manual", id: String(req.params.manualInvoiceId) }, emails: body.emails }));
    } catch (err) {
      next(err);
    }
  };

  resubmitManualInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { descriptionFixes } = resubmitManualInvoiceSchema.parse(req.body ?? {});
      await this.resubmitUseCase.execute({ type: "manual", id: req.params.manualInvoiceId }, descriptionFixes);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  getByCreditNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getCreditNoteUseCase.execute(req.params.creditNoteId);
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = note;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlByCreditNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getCreditNoteUseCase.execute(req.params.creditNoteId);
      res.type("application/xml").send(note.signedXmlContent ?? note.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  resubmitCreditNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.resubmitCreditNoteUseCase.execute(req.params.creditNoteId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  getByDebitNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getDebitNoteUseCase.execute(req.params.debitNoteId);
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = note;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlByDebitNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getDebitNoteUseCase.execute(req.params.debitNoteId);
      res.type("application/xml").send(note.signedXmlContent ?? note.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  resubmitDebitNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.resubmitDebitNoteUseCase.execute(req.params.debitNoteId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  getBySupportDocument = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getSupportDocumentUseCase.execute(req.params.purchaseId);
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = doc;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlBySupportDocument = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getSupportDocumentUseCase.execute(req.params.purchaseId);
      res.type("application/xml").send(doc.signedXmlContent ?? doc.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  resubmitSupportDocument = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.resubmitSupportDocumentUseCase.execute(req.params.purchaseId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  getByPayrollDetail = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getPayrollUseCase.execute(req.params.payrollDetailId);
      const { xmlContent: _xmlContent, signedXmlContent: _signedXmlContent, ...metadata } = doc;
      res.json(metadata);
    } catch (err) {
      next(err);
    }
  };

  getXmlByPayrollDetail = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getPayrollUseCase.execute(req.params.payrollDetailId);
      res.type("application/xml").send(doc.signedXmlContent ?? doc.xmlContent);
    } catch (err) {
      next(err);
    }
  };

  /** Nota de ajuste de eliminacion: anula ante la DIAN la nomina electronica ya aceptada. */
  deletePayrollDetail = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reason } = z.object({ reason: z.string().trim().min(5, "Escriba el motivo de la eliminacion").max(250) }).parse(req.body);
      res.json(await this.deletePayrollUseCase.execute(req.params.payrollDetailId, reason));
    } catch (err) {
      next(err);
    }
  };

  resubmitPayrollDetail = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.resubmitPayrollUseCase.execute(req.params.payrollDetailId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  // ---- RIDE (representacion grafica en PDF), ver application/ride-data-mapper.ts +
  // infrastructure/pdfkit-ride-renderer.ts. Reusa el mismo Get*UseCase que ya sirve el XML.
  // `?format=thermal` cambia al layout de tirilla de 80mm (renderThermalReceiptPdf) pensado para
  // imprimirse en una impresora termica de mostrador; sin el query param, el A4 de siempre. ----

  private async renderPdf(data: RideDocumentData, req: Request): Promise<Buffer> {
    return req.query.format === "thermal" ? renderThermalReceiptPdf(data) : renderRidePdf(data);
  }

  /** Comprobante de venta (sin factura electronica) con los datos de la venta, ver mapSaleToReceiptData. */
  private async buildSaleReceipt(saleId: string): Promise<RideDocumentData> {
    const sale = await this.saleRepo.findByIdOrThrow(saleId);
    const company = await this.companyReader.findByIdOrThrow(getTenantContext().companyId);
    const products = await prisma.product.findMany({
      where: { id: { in: sale.items.map((i) => i.productId) } },
      select: { id: true, name: true },
    });
    const productName = new Map(products.map((p) => [p.id, p.name]));
    const customer = sale.customerId
      ? await prisma.customer.findFirst({ where: { id: sale.customerId }, select: { name: true, documentType: true, documentNumber: true } })
      : null;
    return mapSaleToReceiptData(
      {
        number: sale.number,
        createdAt: sale.createdAt,
        subtotal: sale.subtotal,
        discountTotal: sale.discountTotal,
        taxTotal: sale.taxTotal,
        total: sale.total,
        items: sale.items.map((i) => ({ productName: productName.get(i.productId) ?? "Producto", quantity: i.quantity, unitPrice: i.unitPrice, total: Math.round((i.total - i.taxAmount) * 100) / 100 })),
        payments: sale.payments,
        customer,
      },
      { nit: company.nit, legalName: company.legalName },
      company
    );
  }

  private async getCompanyInfo(): Promise<RideCompanyInfo> {
    return this.companyReader.findByIdOrThrow(getTenantContext().companyId);
  }

  private async findResolutionInfo(documentType: DianDocumentType, fullNumber: string): Promise<RideResolutionInfo | null> {
    const resolutions = await this.numberingResolutionRepo.list();
    return findResolutionForFullNumber(resolutions, documentType, fullNumber);
  }

  getPdfBySale = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "sale", id: req.params.saleId }).catch((err) => {
        // Sin factura electronica (DIAN sin configurar o generacion fallida) la tirilla igual debe
        // salir: el cajero se la entrega al cliente en cada venta.
        if (err instanceof NotFoundError && req.query.format === "thermal") return null;
        throw err;
      });
      if (!invoice) {
        res.type("application/pdf").send(await renderThermalReceiptPdf(await this.buildSaleReceipt(req.params.saleId)));
        return;
      }
      const [company, resolution] = await Promise.all([this.getCompanyInfo(), this.findResolutionInfo("FACTURA_VENTA", invoice.fullNumber)]);
      const pdf = await this.renderPdf(mapInvoiceToRideData(invoice, company, resolution), req);
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  getPdfByManualInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invoice = await this.getInvoiceUseCase.execute({ type: "manual", id: req.params.manualInvoiceId });
      const [company, resolution] = await Promise.all([this.getCompanyInfo(), this.findResolutionInfo("FACTURA_VENTA", invoice.fullNumber)]);
      const pdf = await this.renderPdf(mapInvoiceToRideData(invoice, company, resolution), req);
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  /** PDF BORRADOR de lo que el usuario lleva escrito en «Factura electronica», sin guardar nada. */
  previewManualInvoicePdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = previewManualInvoiceSchema.parse(req.body);
      const company = await this.companyReader.findByIdOrThrow(getTenantContext().companyId);
      const customer = input.newCustomer
        ? input.newCustomer
        : input.customerId
          ? await prisma.customer.findFirst({ where: { id: input.customerId }, select: { name: true, documentType: true, documentNumber: true } })
          : null;
      const now = new Date();
      const resolution = (await this.numberingResolutionRepo.list()).find(
        (r) =>
          r.documentType === "FACTURA_VENTA" &&
          r.isActive &&
          r.validFrom <= now &&
          r.validUntil >= now &&
          (r.branchId === null || r.branchId === input.branchId)
      );
      const data = mapManualPreviewToRideData(
        {
          items: input.items,
          customer,
          paymentForm: input.paymentForm ?? (input.customerId || input.newCustomer ? "CREDIT" : "CASH"),
          paymentMethod: input.paymentMethod,
          dueDate: input.dueDate,
          observation: input.observation,
        },
        { nit: company.nit, legalName: company.legalName },
        company,
        resolution
          ? { resolutionNumber: resolution.resolutionNumber, prefix: resolution.prefix, rangeFrom: resolution.rangeFrom, rangeTo: resolution.rangeTo, validFrom: resolution.validFrom, validUntil: resolution.validUntil }
          : null,
        now
      );
      res.type("application/pdf").send(await renderRidePdf(data));
    } catch (err) {
      next(err);
    }
  };

  getPdfByCreditNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getCreditNoteUseCase.execute(req.params.creditNoteId);
      const [company, resolution] = await Promise.all([this.getCompanyInfo(), this.findResolutionInfo("NOTA_CREDITO", note.fullNumber)]);
      const pdf = await this.renderPdf(mapNoteToRideData(note, "CREDIT", company, resolution), req);
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  getPdfByDebitNote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const note = await this.getDebitNoteUseCase.execute(req.params.debitNoteId);
      const [company, resolution] = await Promise.all([this.getCompanyInfo(), this.findResolutionInfo("NOTA_DEBITO", note.fullNumber)]);
      const pdf = await this.renderPdf(mapNoteToRideData(note, "DEBIT", company, resolution), req);
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  getPdfBySupportDocument = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getSupportDocumentUseCase.execute(req.params.purchaseId);
      const [company, resolution] = await Promise.all([this.getCompanyInfo(), this.findResolutionInfo("DOCUMENTO_SOPORTE", doc.fullNumber)]);
      const pdf = await this.renderPdf(mapSupportDocumentToRideData(doc, company, resolution), req);
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  getPdfByPayrollDetail = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await this.getPayrollUseCase.execute(req.params.payrollDetailId);
      const company = await this.getCompanyInfo();
      // Formato de nomina (igual a la factura); la tirilla termica sigue con el layout generico.
      const pdf =
        req.query.format === "thermal"
          ? await renderThermalReceiptPdf(mapPayrollToRideData(doc, company))
          : await renderPayrollPdf(mapPayrollToPayrollPdfData(doc, company));
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  // ---- Envio del RIDE por WhatsApp (item 41 de docs/ALCANCE.md), ver
  // application/use-cases/send-invoice-whatsapp.use-case.ts. ----

  listSaleWhatsAppDeliveries = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const deliveries = await this.whatsAppDeliveryLogRepo.list({
        companyId: getTenantContext().companyId,
        messageType: "SALE_INVOICE_RIDE",
        referenceId: req.params.saleId,
      });
      res.json({ data: deliveries });
    } catch (err) {
      next(err);
    }
  };

  resendSaleWhatsApp = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sale = await this.saleRepo.findByIdOrThrow(req.params.saleId);
      await this.sendInvoiceWhatsAppUseCase.execute({ saleId: sale.id, customerId: sale.customerId });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };
}
