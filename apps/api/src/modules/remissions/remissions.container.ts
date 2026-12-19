import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { AuditService } from "../audit/application/audit.service";
import { postInventoryJournalEntryUseCase } from "../accounting/accounting.container";
import { customerRepo } from "../customers/customer.container";
import { documentStockIssuer } from "../inventory/stock/stock.container";
import { RemissionUseCases } from "./application/remission.use-cases";
import { PrismaRemissionRepository } from "./infrastructure/prisma-remission.repository";
import { RemissionController } from "./interfaces/remission.controller";

/** Exportado: manual-invoicing.container.ts lo usa para marcar la remision como facturada. */
export const remissionUseCases = new RemissionUseCases(
  new PrismaRemissionRepository(),
  customerRepo,
  documentStockIssuer,
  postInventoryJournalEntryUseCase,
  new AuditService(new PrismaAuditLogRepository())
);

export const remissionController = new RemissionController(remissionUseCases);
