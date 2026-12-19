import { importSiigoInvoicesSchema } from "@erp/shared-types";
import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import { ValidationError } from "../../../shared/errors/app-error";
import type { ImportSiigoInvoicesUseCase } from "../application/use-cases/import-siigo-invoices.use-case";
import type { NextFunction, Request, Response } from "express";
import type { CreateManualInvoiceUseCase } from "../application/use-cases/create-manual-invoice.use-case";
import type { GetManualInvoiceUseCase } from "../application/use-cases/get-manual-invoice.use-case";
import type { ListManualInvoicesUseCase } from "../application/use-cases/list-manual-invoices.use-case";
import type { VoidManualInvoiceUseCase } from "../application/use-cases/void-manual-invoice.use-case";
import type { ExtractQuoteUseCase } from "../application/use-cases/extract-quote.use-case";
import { documentFileSchema } from "../../../shared/ai/document-file";
import { createManualInvoiceSchema, voidManualInvoiceSchema } from "./manual-invoicing.validators";

export class ManualInvoicingController {
  constructor(
    private readonly createUseCase: CreateManualInvoiceUseCase,
    private readonly getUseCase: GetManualInvoiceUseCase,
    private readonly listUseCase: ListManualInvoicesUseCase,
    private readonly voidUseCase: VoidManualInvoiceUseCase,
    private readonly extractQuoteUseCase: ExtractQuoteUseCase,
    private readonly importSiigoInvoicesUseCase: ImportSiigoInvoicesUseCase
  ) {}

  /** Facturas historicas de Siigo (ver ImportSiigoInvoicesUseCase): sucursal del usuario o la primera. */
  importSiigo = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = importSiigoInvoicesSchema.parse(req.body);
      const ctx = getTenantContext();
      const branchId = ctx.branchId ?? (await prisma.branch.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } }))?.id;
      if (!branchId) throw new ValidationError("La empresa no tiene sucursales");
      res.json(await this.importSiigoInvoicesUseCase.execute(body, { branchId, userId: ctx.userId }));
    } catch (err) {
      next(err);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createManualInvoiceSchema.parse(req.body);
      res.status(201).json(await this.createUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  get = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  list = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  extractQuote = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = documentFileSchema.parse(req.body);
      res.json(await this.extractQuoteUseCase.execute({ base64: body.fileBase64, mediaType: body.mediaType }));
    } catch (err) {
      next(err);
    }
  };

  void = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = voidManualInvoiceSchema.parse(req.body);
      res.status(201).json(await this.voidUseCase.execute({ manualInvoiceId: String(req.params.id), reason: body.reason }));
    } catch (err) {
      next(err);
    }
  };
}
