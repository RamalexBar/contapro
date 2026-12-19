import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { AuditService } from "../audit/application/audit.service";
import { objectStorage } from "../../shared/storage/storage.container";
import { PendingSupportUseCases } from "./application/pending-support.use-cases";
import { PrismaPendingSupportRepository } from "./infrastructure/prisma-pending-support.repository";
import { PendingSupportController } from "./interfaces/pending-support.controller";

export const pendingSupportController = new PendingSupportController(
  new PendingSupportUseCases(new PrismaPendingSupportRepository(objectStorage), new AuditService(new PrismaAuditLogRepository()))
);
