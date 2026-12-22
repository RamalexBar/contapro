import { parseDateRange, paymentMethodLabel } from "../../../shared/http/payment-history-query";
import type { NextFunction, Request, Response } from "express";
import type { CreateSupplierUseCase } from "../application/use-cases/create-supplier.use-case";
import type { UpdateSupplierUseCase } from "../application/use-cases/update-supplier.use-case";
import type { ListSuppliersUseCase } from "../application/use-cases/list-suppliers.use-case";
import type { CreatePurchaseUseCase } from "../application/use-cases/create-purchase.use-case";
import type { ListPurchasesUseCase } from "../application/use-cases/list-purchases.use-case";
import type { CreatePurchaseOrderUseCase } from "../application/use-cases/create-purchase-order.use-case";
import type { SendPurchaseOrderUseCase } from "../application/use-cases/send-purchase-order.use-case";
import type { ListPurchaseOrdersUseCase } from "../application/use-cases/list-purchase-orders.use-case";
import type { GetPurchaseOrderUseCase } from "../application/use-cases/get-purchase-order.use-case";
import type { ReceiveGoodsUseCase } from "../application/use-cases/receive-goods.use-case";
import type { ListGoodsReceiptsUseCase } from "../application/use-cases/list-goods-receipts.use-case";
import type { GetGoodsReceiptUseCase } from "../application/use-cases/get-goods-receipt.use-case";
import type { ListAccountsPayableUseCase } from "../application/use-cases/list-accounts-payable.use-case";
import type { RegisterSupplierPaymentUseCase } from "../application/use-cases/register-supplier-payment.use-case";
import type { CancelPurchaseUseCase } from "../application/use-cases/cancel-purchase.use-case";
import type { ExtractPurchaseInvoiceUseCase } from "../application/use-cases/extract-purchase-invoice.use-case";
import type { ISupplierRepository } from "../domain/supplier.repository";
import type { IAccountPayableRepository } from "../domain/account-payable.repository";
import { basePrisma } from "@erp/database";
import { prisma } from "../../../shared/prisma/prisma-client";
import { formatCOP } from "@erp/shared-utils";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError, ValidationError } from "../../../shared/errors/app-error";
import type { IExpenseCategoryRepository } from "../../expenses/domain/expense-category.repository";
import type { IChartOfAccountsRepository } from "../../accounting/domain/chart-of-accounts.repository";
import { renderSimpleDocumentPdf } from "../../../shared/pdf/simple-document-renderer";
import {
  createPurchaseOrderSchema,
  createPurchaseSchema,
  previewPurchaseSchema,
  createSupplierSchema,
  updateSupplierSchema,
  extractPurchaseInvoiceSchema,
  receiveGoodsSchema,
  registerSupplierPaymentSchema,
} from "./suppliers.validators";

export class SuppliersController {
  constructor(
    private readonly createSupplierUseCase: CreateSupplierUseCase,
    private readonly listSuppliersUseCase: ListSuppliersUseCase,
    private readonly createPurchaseUseCase: CreatePurchaseUseCase,
    private readonly listPurchasesUseCase: ListPurchasesUseCase,
    private readonly createPurchaseOrderUseCase: CreatePurchaseOrderUseCase,
    private readonly sendPurchaseOrderUseCase: SendPurchaseOrderUseCase,
    private readonly listPurchaseOrdersUseCase: ListPurchaseOrdersUseCase,
    private readonly getPurchaseOrderUseCase: GetPurchaseOrderUseCase,
    private readonly receiveGoodsUseCase: ReceiveGoodsUseCase,
    private readonly listGoodsReceiptsUseCase: ListGoodsReceiptsUseCase,
    private readonly getGoodsReceiptUseCase: GetGoodsReceiptUseCase,
    private readonly listAccountsPayableUseCase: ListAccountsPayableUseCase,
    private readonly registerSupplierPaymentUseCase: RegisterSupplierPaymentUseCase,
    private readonly cancelPurchaseUseCase: CancelPurchaseUseCase,
    private readonly extractPurchaseInvoiceUseCase: ExtractPurchaseInvoiceUseCase,
    private readonly supplierRepo: ISupplierRepository,
    private readonly accountPayableRepo: IAccountPayableRepository,
    private readonly updateSupplierUseCase: UpdateSupplierUseCase,
    private readonly expenseCategoryRepo?: IExpenseCategoryRepository,
    private readonly accountRepo?: Pick<IChartOfAccountsRepository, "findByIdOrThrow">
  ) {}

  private async getCompanyOrThrow() {
    const company = await basePrisma.company.findFirst({ where: { id: getTenantContext().companyId } });
    if (!company) throw new NotFoundError("Company", getTenantContext().companyId);
    return company;
  }

  createSupplier = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createSupplierSchema.parse(req.body);
      res.status(201).json(await this.createSupplierUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  updateSupplier = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = updateSupplierSchema.parse(req.body);
      res.json(await this.updateSupplierUseCase.execute(req.params.id, body));
    } catch (err) {
      next(err);
    }
  };

  listSuppliers = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const search = typeof req.query.search === "string" ? req.query.search : undefined;
      res.json({ data: await this.listSuppliersUseCase.execute(search) });
    } catch (err) {
      next(err);
    }
  };

  createPurchase = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createPurchaseSchema.parse(req.body);
      res.status(201).json(await this.createPurchaseUseCase.execute(await this.resolvePurchaseAccounts(body)));
    } catch (err) {
      next(err);
    }
  };

  // «Ver contabilizacion» antes de crear la compra (como Siigo): no guarda nada.
  previewPurchaseEntry = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = previewPurchaseSchema.parse(req.body);
      res.json(await this.createPurchaseUseCase.preview(await this.resolvePurchaseAccounts(body)));
    } catch (err) {
      next(err);
    }
  };

  /** Valida y traduce las cuentas que eligio el usuario (gasto, cuenta por pagar, caja, cuentas cambiadas). */
  private async resolvePurchaseAccounts<
    T extends {
      expenseCategoryId?: string;
      destinationAccountId?: string;
      expenseLines?: Array<{ accountId: string; description: string; quantity: number; unitPrice: number; withholdingConceptId?: string }>;
      payment?: { form: "CREDIT" | "CASH" | "BANK"; payableAccountId?: string; cashAccountId?: string; bankAccountId?: string };
      accountOverrides?: Record<string, string>;
    },
  >(parsed: T) {
    {
      const { expenseCategoryId, destinationAccountId, expenseLines: rawLines, payment, ...body } = parsed;
      // Compra de un servicio (ej. contrato AIU, honorarios): se debita la cuenta de gasto de la
      // categoria elegida en vez de 1435 Inventarios. El caso de uso rechaza si ademas trae productos.
      let destinationAccount: { code: string; name: string } | undefined;
      if (destinationAccountId) {
        // findByIdOrThrow filtra por empresa (no se puede usar una cuenta de otro tenant).
        const account = await this.accountRepo!.findByIdOrThrow(destinationAccountId);
        if (!["5", "6", "7"].includes(account.code[0] ?? "")) throw new ValidationError(`La cuenta ${account.code} no es de costos ni gastos (clases 5, 6 o 7)`);
        if (!account.isActive || !account.acceptsEntries) throw new ValidationError(`La cuenta ${account.code} ${account.name} no recibe movimientos`);
        destinationAccount = { code: account.code, name: account.name };
      } else if (expenseCategoryId) {
        const category = await this.expenseCategoryRepo!.findByIdOrThrow(expenseCategoryId);
        if (!category.isActive) throw new ValidationError(`La categoria de gasto ${category.name} esta inactiva`);
        destinationAccount = { code: category.accountCode, name: category.name };
      }
      // Renglones de gasto: cada cuenta debe ser de costos o gastos y recibir movimientos.
      const expenseLines = rawLines
        ? await Promise.all(
            rawLines.map(async ({ accountId, ...line }, i) => {
              const account = await this.accountRepo!.findByIdOrThrow(accountId);
              if (!["5", "6", "7"].includes(account.code[0] ?? "")) throw new ValidationError(`Renglon ${i + 1}: la cuenta ${account.code} no es de costos ni gastos (clases 5, 6 o 7)`);
              if (!account.isActive || !account.acceptsEntries) throw new ValidationError(`Renglon ${i + 1}: la cuenta ${account.code} ${account.name} no recibe movimientos`);
              return { ...line, account: { code: account.code, name: account.name } };
            })
          )
        : undefined;
      if (payment?.payableAccountId) {
        const account = await this.accountRepo!.findByIdOrThrow(payment.payableAccountId);
        if (account.code[0] !== "2") throw new ValidationError(`La cuenta por pagar ${account.code} no es un pasivo (clase 2)`);
        if (!account.isActive || !account.acceptsEntries) throw new ValidationError(`La cuenta ${account.code} ${account.name} no recibe movimientos`);
      }
      if (payment?.cashAccountId) {
        const account = await this.accountRepo!.findByIdOrThrow(payment.cashAccountId);
        if (!account.code.startsWith("1105")) throw new ValidationError(`La cuenta ${account.code} no es de caja (1105)`);
        if (!account.isActive || !account.acceptsEntries) throw new ValidationError(`La cuenta ${account.code} ${account.name} no recibe movimientos`);
      }
      // Cuenta por pagar cambiada en «Ver contabilizacion»: debe ser un pasivo, igual que la elegida en Forma de pago.
      const payableOverride = body.accountOverrides?.pagar;
      if (payableOverride) {
        const account = await this.accountRepo!.findByIdOrThrow(payableOverride);
        if (account.code[0] !== "2") throw new ValidationError(`La cuenta por pagar ${account.code} no es un pasivo (clase 2)`);
      }
      // De contado, la cuenta por pagar se cancela en el mismo momento: no se elige.
      const paymentInput = payment ? { ...payment, payableAccountId: payment.form === "CREDIT" ? payment.payableAccountId : undefined } : undefined;
      return { ...body, destinationAccount, expenseLines, payment: paymentInput };
    }
  }

  extractPurchaseInvoice = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = extractPurchaseInvoiceSchema.parse(req.body);
      const company = await this.getCompanyOrThrow();
      res.json(
        await this.extractPurchaseInvoiceUseCase.execute({ base64: body.fileBase64, mediaType: body.mediaType }, { companyNit: company.nit ?? undefined })
      );
    } catch (err) {
      next(err);
    }
  };

  listPurchases = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listPurchasesUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  cancelPurchase = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.cancelPurchaseUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  createPurchaseOrder = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createPurchaseOrderSchema.parse(req.body);
      res.status(201).json(await this.createPurchaseOrderUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  listPurchaseOrders = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listPurchaseOrdersUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  getPurchaseOrder = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getPurchaseOrderUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  sendPurchaseOrder = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.sendPurchaseOrderUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  receiveGoods = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = receiveGoodsSchema.parse(req.body);
      res.status(201).json(await this.receiveGoodsUseCase.execute(body));
    } catch (err) {
      next(err);
    }
  };

  listGoodsReceipts = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await this.listGoodsReceiptsUseCase.execute() });
    } catch (err) {
      next(err);
    }
  };

  getGoodsReceipt = async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.json(await this.getGoodsReceiptUseCase.execute(req.params.id));
    } catch (err) {
      next(err);
    }
  };

  listAccountsPayable = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      res.json({ data: await this.listAccountsPayableUseCase.execute(status) });
    } catch (err) {
      next(err);
    }
  };

  registerSupplierPayment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = registerSupplierPaymentSchema.parse(req.body);
      res.status(201).json(await this.registerSupplierPaymentUseCase.execute({ accountPayableId: req.params.id, ...body }));
    } catch (err) {
      next(err);
    }
  };

  getPurchaseOrderPdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const po = await this.getPurchaseOrderUseCase.execute(req.params.id);
      const [company, supplier, products] = await Promise.all([
        this.getCompanyOrThrow(),
        this.supplierRepo.findByIdOrThrow(po.supplierId),
        prisma.product.findMany({ where: { id: { in: po.items.map((i) => i.productId) } }, select: { id: true, name: true } }),
      ]);
      const productName = (id: string) => products.find((p) => p.id === id)?.name ?? "(producto no encontrado)";

      const pdf = await renderSimpleDocumentPdf({
        company: { name: company.name, nit: company.nit },
        title: "Orden de compra",
        fields: [
          { label: "Proveedor", value: supplier.name },
          { label: "Fecha", value: po.createdAt.toISOString().slice(0, 10) },
          ...(po.expectedDate ? [{ label: "Fecha esperada", value: po.expectedDate.toISOString().slice(0, 10) }] : []),
        ],
        items: po.items.map((item) => ({
          description: productName(item.productId),
          quantity: String(item.quantity),
          unitPrice: formatCOP(item.unitCost),
          amount: formatCOP(item.total),
        })),
        totalLabel: "Total",
        total: formatCOP(po.total),
        generatedAt: new Date(),
      });
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  /** Historial de comprobantes de pago a proveedores, para reimprimir cualquiera. */
  listSupplierPayments = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const supplierId = typeof req.query.supplierId === "string" && req.query.supplierId ? req.query.supplierId : undefined;
      res.json({ data: await this.accountPayableRepo.listPayments({ ...parseDateRange(req), supplierId }) });
    } catch (err) {
      next(err);
    }
  };

  getSupplierPaymentPdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await this.accountPayableRepo.findPaymentByIdOrThrow(req.params.id);
      const accountPayable = await this.accountPayableRepo.findByIdOrThrow(payment.accountPayableId);
      const [company, supplier] = await Promise.all([this.getCompanyOrThrow(), this.supplierRepo.findByIdOrThrow(accountPayable.supplierId)]);

      const pdf = await renderSimpleDocumentPdf({
        company: { name: company.name, nit: company.nit },
        title: "Recibo de pago a proveedor",
        fields: [
          { label: "Proveedor", value: supplier.name },
          { label: "Documento", value: `${supplier.documentType} ${supplier.nit}` },
          { label: "Abono a", value: accountPayable.documentLabel },
          { label: "Fecha de pago", value: payment.paidAt.toISOString().slice(0, 10) },
          { label: "Medio de pago", value: paymentMethodLabel(payment.method) },
          { label: "Estado", value: payment.status === "REVERSED" ? "Reversado" : "Registrado" },
        ],
        totalLabel: "Monto pagado",
        total: formatCOP(payment.amount),
        generatedAt: new Date(),
      });
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };
}
