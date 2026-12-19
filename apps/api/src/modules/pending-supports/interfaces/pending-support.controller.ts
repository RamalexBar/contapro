import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { PendingSupportUseCases } from "../application/pending-support.use-cases";

const uploadSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().min(1),
  fileBase64: z.string().min(1),
  note: z.string().max(250).optional(),
});
const postSchema = z.object({
  documentType: z.enum(["PURCHASE", "EXPENSE"]),
  documentId: z.string().uuid(),
  documentLabel: z.string().trim().min(1).max(120),
});
const statusSchema = z.enum(["PENDING", "POSTED", "DISCARDED"]).optional();

/** /pending-supports: Soporte por legalizar (Compras y gastos). */
export class PendingSupportController {
  constructor(private readonly useCases: PendingSupportUseCases) {}

  list = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = statusSchema.parse(req.query.status || undefined);
      res.json({ data: await this.useCases.list(status) });
    } catch (err) {
      next(err);
    }
  };

  upload = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = uploadSchema.parse(req.body);
      const data = Buffer.from(body.fileBase64, "base64");
      res.status(201).json(await this.useCases.upload({ fileName: body.fileName, mimeType: body.mimeType, data, note: body.note }));
    } catch (err) {
      next(err);
    }
  };

  file = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = await this.useCases.file(String(req.params.id));
      res.setHeader("Content-Type", file.mimeType);
      res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(file.fileName)}"`);
      res.send(file.data);
    } catch (err) {
      next(err);
    }
  };

  post = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.useCases.post(String(req.params.id), postSchema.parse(req.body));
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  };

  discard = async (req: Request, res: Response, next: NextFunction) => {
    try {
      await this.useCases.discard(String(req.params.id));
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  };
}
