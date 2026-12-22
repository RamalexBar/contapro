import { DianReceivedController } from "./interfaces/dian-received.controller";
import { ReviewDianReceivedUseCase } from "./application/use-cases/review-dian-received.use-case";
import { PrismaDianReceivedStore } from "./infrastructure/prisma-dian-received.store";
import { SiigoPurchasesController } from "./interfaces/siigo-purchases.controller";
import { ImportSiigoPurchasesUseCase } from "./application/use-cases/import-siigo-purchases.use-case";
import { PrismaSiigoPurchaseImportStore } from "./infrastructure/prisma-siigo-purchase-import.store";
import { siigoThirdPartyDirectory } from "../accounting/accounting.container";
import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { PayrollParameterUvtProvider } from "./infrastructure/payroll-parameter-uvt-provider";
import { UpdateSupplierUseCase } from "./application/use-cases/update-supplier.use-case";
import { AuditService } from "../audit/application/audit.service";
import {
  postPurchaseJournalEntryUseCase,
  postSupplierPaymentJournalEntryUseCase,
  voidJournalEntryUseCase,
  withholdingConceptRepository,
  chartOfAccountsRepository,
} from "../accounting/accounting.container";
// Instancia propia, no importada de accounting.container.ts (que no la exporta): mismo criterio
// ya usado con PrismaCashSessionRepository en accounting.container.ts / PrismaSupplierRepository
// en electronic-invoicing.container.ts -- el repositorio no tiene estado propio, instanciarlo dos
// veces es seguro.
import { PrismaJournalEntryRepository } from "../accounting/infrastructure/prisma-journal-entry.repository";
import { PrismaFinancialPeriodRepository } from "../accounting/infrastructure/prisma-financial-period.repository";
import { generateElectronicSupportDocumentUseCase } from "../electronic-invoicing/electronic-invoicing.container";
import { stockRepo } from "../inventory/stock/stock.container";
import { createProductUseCase, productRepo } from "../inventory/product/product.container";
import { PrismaSupplierRepository } from "./infrastructure/prisma-supplier.repository";
import { PrismaPurchaseRepository } from "./infrastructure/prisma-purchase.repository";
import { PrismaPurchaseOrderRepository } from "./infrastructure/prisma-purchase-order.repository";
import { PrismaGoodsReceiptRepository } from "./infrastructure/prisma-goods-receipt.repository";
import { PrismaAccountPayableRepository } from "./infrastructure/prisma-account-payable.repository";
import { CreateSupplierUseCase } from "./application/use-cases/create-supplier.use-case";
import { ListSuppliersUseCase } from "./application/use-cases/list-suppliers.use-case";
import { CreatePurchaseUseCase } from "./application/use-cases/create-purchase.use-case";
import { ListPurchasesUseCase } from "./application/use-cases/list-purchases.use-case";
import { CreatePurchaseOrderUseCase } from "./application/use-cases/create-purchase-order.use-case";
import { SendPurchaseOrderUseCase } from "./application/use-cases/send-purchase-order.use-case";
import { ListPurchaseOrdersUseCase } from "./application/use-cases/list-purchase-orders.use-case";
import { GetPurchaseOrderUseCase } from "./application/use-cases/get-purchase-order.use-case";
import { ReceiveGoodsUseCase } from "./application/use-cases/receive-goods.use-case";
import { ListGoodsReceiptsUseCase } from "./application/use-cases/list-goods-receipts.use-case";
import { GetGoodsReceiptUseCase } from "./application/use-cases/get-goods-receipt.use-case";
import { ListAccountsPayableUseCase } from "./application/use-cases/list-accounts-payable.use-case";
import { RegisterSupplierPaymentUseCase } from "./application/use-cases/register-supplier-payment.use-case";
import { CancelPurchaseUseCase } from "./application/use-cases/cancel-purchase.use-case";
import { ExtractPurchaseInvoiceUseCase } from "./application/use-cases/extract-purchase-invoice.use-case";
import { ClaudeInvoiceExtractionService } from "./infrastructure/claude-invoice-extraction.service";
import { SuppliersController } from "./interfaces/suppliers.controller";
import { expenseCategoryRepo } from "../expenses/expenses.container";

const supplierRepo = new PrismaSupplierRepository();
const invoiceExtractionService = new ClaudeInvoiceExtractionService();
const purchaseRepo = new PrismaPurchaseRepository();
const purchaseOrderRepo = new PrismaPurchaseOrderRepository();
const goodsReceiptRepo = new PrismaGoodsReceiptRepository();
const accountPayableRepo = new PrismaAccountPayableRepository();
const journalRepo = new PrismaJournalEntryRepository();
const auditService = new AuditService(new PrismaAuditLogRepository());

const receiveGoodsUseCase = new ReceiveGoodsUseCase(goodsReceiptRepo, purchaseOrderRepo, stockRepo, auditService);

export const registerSupplierPaymentUseCase = new RegisterSupplierPaymentUseCase(
  accountPayableRepo,
  supplierRepo,
  postSupplierPaymentJournalEntryUseCase,
  auditService
);

export const createPurchaseUseCase = new CreatePurchaseUseCase(
  purchaseRepo,
  supplierRepo,
  withholdingConceptRepository,
  postPurchaseJournalEntryUseCase,
  generateElectronicSupportDocumentUseCase,
  auditService,
  { productRepo, createProduct: createProductUseCase, receiveGoods: receiveGoodsUseCase },
  new PayrollParameterUvtProvider(),
  new PrismaFinancialPeriodRepository(),
  registerSupplierPaymentUseCase,
  postSupplierPaymentJournalEntryUseCase
);

export const cancelPurchaseUseCase = new CancelPurchaseUseCase(
  purchaseRepo,
  accountPayableRepo,
  journalRepo,
  voidJournalEntryUseCase,
  auditService,
  goodsReceiptRepo,
  stockRepo
);

// Exportado para la API publica (resolver/crear proveedor por NIT sin exponer el id interno de
// Contapro al POS externo) -- mismo criterio que customerRepo en customers.container.ts.
export { supplierRepo };

export const suppliersController = new SuppliersController(
  new CreateSupplierUseCase(supplierRepo, auditService),
  new ListSuppliersUseCase(supplierRepo),
  createPurchaseUseCase,
  new ListPurchasesUseCase(purchaseRepo),
  new CreatePurchaseOrderUseCase(purchaseOrderRepo, auditService),
  new SendPurchaseOrderUseCase(purchaseOrderRepo, auditService),
  new ListPurchaseOrdersUseCase(purchaseOrderRepo),
  new GetPurchaseOrderUseCase(purchaseOrderRepo),
  receiveGoodsUseCase,
  new ListGoodsReceiptsUseCase(goodsReceiptRepo),
  new GetGoodsReceiptUseCase(goodsReceiptRepo),
  new ListAccountsPayableUseCase(accountPayableRepo),
  registerSupplierPaymentUseCase,
  cancelPurchaseUseCase,
  new ExtractPurchaseInvoiceUseCase(invoiceExtractionService, supplierRepo, productRepo, purchaseRepo),
  supplierRepo,
  accountPayableRepo,
  new UpdateSupplierUseCase(supplierRepo, auditService),
  expenseCategoryRepo,
  chartOfAccountsRepository
);

export const siigoPurchasesController = new SiigoPurchasesController(
  new ImportSiigoPurchasesUseCase(new PrismaSiigoPurchaseImportStore(), siigoThirdPartyDirectory, auditService)
);

export const dianReceivedController = new DianReceivedController(new ReviewDianReceivedUseCase(new PrismaDianReceivedStore()));
