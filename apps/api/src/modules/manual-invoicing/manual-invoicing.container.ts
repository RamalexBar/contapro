import { remissionUseCases } from "../remissions/remissions.container";
import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { AuditService } from "../audit/application/audit.service";
import { companyProfileRepo } from "../company/company.container";
import { electronicInvoiceRepo, generateElectronicCreditNoteUseCase, generateElectronicInvoiceUseCase, numberingResolutionRepo } from "../electronic-invoicing/electronic-invoicing.container";
import { creditNoteRepo } from "../pos/credit-note/credit-note.container";
import { postManualInvoiceJournalEntryUseCase, postNoteJournalEntryUseCase, siigoThirdPartyDirectory } from "../accounting/accounting.container";
import { ImportSiigoInvoicesUseCase } from "./application/use-cases/import-siigo-invoices.use-case";
import { PrismaSiigoInvoiceImportStore } from "./infrastructure/prisma-siigo-invoice-import.store";
import { accountReceivableRepo } from "../collections/collections.container";
import { PrismaManualInvoiceRepository } from "./infrastructure/prisma-manual-invoice.repository";
import { CreateManualInvoiceUseCase } from "./application/use-cases/create-manual-invoice.use-case";
import { GetManualInvoiceUseCase } from "./application/use-cases/get-manual-invoice.use-case";
import { ListManualInvoicesUseCase } from "./application/use-cases/list-manual-invoices.use-case";
import { VoidManualInvoiceUseCase } from "./application/use-cases/void-manual-invoice.use-case";
import { customerRepo } from "../customers/customer.container";
import { ClaudeQuoteExtractionService } from "./infrastructure/claude-quote-extraction.service";
import { ExtractQuoteUseCase } from "./application/use-cases/extract-quote.use-case";
import { ManualInvoicingController } from "./interfaces/manual-invoicing.controller";

const manualInvoiceRepo = new PrismaManualInvoiceRepository();
const auditService = new AuditService(new PrismaAuditLogRepository());

/** Exportados (no solo locales): public-api.container.ts los reusa tal cual para el endpoint
 * POST /public/v1/electronic-invoices -- una factura "solo factura" (sin POS/producto/inventario/
 * contabilizacion) es exactamente lo que ya hace este caso de uso, ver su README. */
export const createUseCase = new CreateManualInvoiceUseCase(
  manualInvoiceRepo,
  companyProfileRepo,
  generateElectronicInvoiceUseCase,
  auditService,
  postManualInvoiceJournalEntryUseCase,
  accountReceivableRepo,
  numberingResolutionRepo,
  remissionUseCases
);
export const getUseCase = new GetManualInvoiceUseCase(manualInvoiceRepo);
const listUseCase = new ListManualInvoicesUseCase(manualInvoiceRepo);
const voidUseCase = new VoidManualInvoiceUseCase(
  manualInvoiceRepo,
  electronicInvoiceRepo,
  creditNoteRepo,
  accountReceivableRepo,
  generateElectronicCreditNoteUseCase,
  postNoteJournalEntryUseCase,
  auditService
);

const extractQuoteUseCase = new ExtractQuoteUseCase(new ClaudeQuoteExtractionService(), customerRepo);

const importSiigoInvoicesUseCase = new ImportSiigoInvoicesUseCase(new PrismaSiigoInvoiceImportStore(), siigoThirdPartyDirectory, auditService);

export const manualInvoicingController = new ManualInvoicingController(
  createUseCase,
  getUseCase,
  listUseCase,
  voidUseCase,
  extractQuoteUseCase,
  importSiigoInvoicesUseCase
);
