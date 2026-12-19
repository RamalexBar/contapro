import { z } from "zod";
import { endOfDayInBogota } from "@erp/shared-utils";
import { buildReceivablesAsOf } from "../application/receivables-as-of";
import type { PrismaReceivableHistoryReader } from "../infrastructure/prisma-receivable-history.reader";
import type { AdjustReceivableUseCase } from "../application/use-cases/adjust-receivable.use-case";
import { parseDateRange, paymentMethodLabel } from "../../../shared/http/payment-history-query";
import type { NextFunction, Request, Response } from "express";
import { basePrisma } from "@erp/database";
import { formatCOP } from "@erp/shared-utils";
import { getTenantContext } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import { renderSimpleDocumentPdf } from "../../../shared/pdf/simple-document-renderer";
import { wompiWebhookSchema } from "../../saas-admin/interfaces/saas-admin.validators";
import type { ListAccountsReceivableUseCase } from "../application/use-cases/list-accounts-receivable.use-case";
import type { RegisterReceivablePaymentUseCase } from "../application/use-cases/register-receivable-payment.use-case";
import type { CreateReceivableCheckoutUseCase } from "../application/use-cases/create-receivable-checkout.use-case";
import type { ConfirmReceivableWompiPaymentUseCase } from "../application/use-cases/confirm-receivable-wompi-payment.use-case";
import type { IAccountReceivableRepository } from "../domain/account-receivable.repository";
import type { ICustomerRepository } from "../../customers/domain/customer.repository";
import { createReceivableCheckoutSchema, registerReceivablePaymentSchema, adjustReceivableSchema } from "./collections.validators";

export class CollectionsController {
  constructor(
    private readonly listAccountsReceivableUseCase: ListAccountsReceivableUseCase,
    private readonly registerReceivablePaymentUseCase: RegisterReceivablePaymentUseCase,
    private readonly createReceivableCheckoutUseCase: CreateReceivableCheckoutUseCase,
    private readonly confirmReceivableWompiPaymentUseCase: ConfirmReceivableWompiPaymentUseCase,
    private readonly accountReceivableRepo: IAccountReceivableRepository,
    private readonly customerRepo: ICustomerRepository,
    private readonly adjustReceivableUseCase: AdjustReceivableUseCase,
    private readonly historyReader: PrismaReceivableHistoryReader
  ) {}

  /** Cartera a una fecha de corte: saldo de cada factura ese dia y sus dias de mora. */
  listAsOf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date);
      const cutoffEnd = endOfDayInBogota(date);
      const rows = buildReceivablesAsOf(cutoffEnd, await this.historyReader.list(cutoffEnd));
      const ids = [...new Set(rows.map((r) => r.customerId))];
      const customers = await Promise.all(ids.map((id) => this.customerRepo.findByIdOrThrow(id).catch(() => null)));
      const byId = new Map(customers.filter((x) => x).map((x) => [x!.id, x!]));
      res.json({
        date,
        data: rows.map((r) => ({ ...r, customerName: byId.get(r.customerId)?.name ?? "", customerDocument: byId.get(r.customerId)?.documentNumber ?? "" })),
      });
    } catch (err) {
      next(err);
    }
  };

  /** Ajuste de cartera: baja el saldo sin recibo de caja (descuento, diferencia menor, castigo). */
  adjust = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = adjustReceivableSchema.parse(req.body);
      res.status(201).json(await this.adjustReceivableUseCase.execute({ accountReceivableId: req.params.id, ...body }));
    } catch (err) {
      next(err);
    }
  };

  listAccountsReceivable = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      res.json({ data: await this.listAccountsReceivableUseCase.execute({ status }) });
    } catch (err) {
      next(err);
    }
  };

  registerPayment = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = registerReceivablePaymentSchema.parse(req.body);
      res.status(201).json(await this.registerReceivablePaymentUseCase.execute({ accountReceivableId: req.params.id, ...body }));
    } catch (err) {
      next(err);
    }
  };

  createCheckout = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = createReceivableCheckoutSchema.parse(req.body);
      res.status(201).json(await this.createReceivableCheckoutUseCase.execute({ accountReceivableId: req.params.id, ...body }));
    } catch (err) {
      next(err);
    }
  };

  /** Historial de recibos de cobro, para reimprimir cualquiera (no solo el ultimo). */
  listPayments = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const customerId = typeof req.query.customerId === "string" && req.query.customerId ? req.query.customerId : undefined;
      res.json({ data: await this.accountReceivableRepo.listPayments({ ...parseDateRange(req), customerId }) });
    } catch (err) {
      next(err);
    }
  };

  getPaymentPdf = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await this.accountReceivableRepo.findPaymentByIdOrThrow(req.params.id);
      const receivable = await this.accountReceivableRepo.findByIdOrThrow(payment.accountReceivableId);
      const [company, customer] = await Promise.all([
        basePrisma.company.findFirst({ where: { id: getTenantContext().companyId } }),
        this.customerRepo.findByIdOrThrow(receivable.customerId),
      ]);
      if (!company) throw new NotFoundError("Company", getTenantContext().companyId);

      const pdf = await renderSimpleDocumentPdf({
        company: { name: company.name, nit: company.nit },
        title: "Recibo de cobro a cliente",
        fields: [
          { label: "Cliente", value: customer.name },
          { label: "Documento", value: `${customer.documentType} ${customer.documentNumber}` },
          { label: "Abono a", value: receivable.documentLabel.startsWith("#") ? `Venta ${receivable.documentLabel}` : `Factura ${receivable.documentLabel}` },
          { label: "Fecha de pago", value: payment.paidAt.toISOString().slice(0, 10) },
          { label: "Medio de pago", value: paymentMethodLabel(payment.method) },
          { label: "Estado", value: payment.status === "REGISTERED" ? "Registrado" : payment.status },
        ],
        totalLabel: "Monto cobrado",
        total: formatCOP(payment.amount),
        generatedAt: new Date(),
      });
      res.type("application/pdf").send(pdf);
    } catch (err) {
      next(err);
    }
  };

  // Publica a proposito -- la llama Wompi, no un usuario autenticado (mismo criterio que
  // saasAdminController.wompiWebhook).
  wompiWebhook = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const event = wompiWebhookSchema.parse(req.body);
      await this.confirmReceivableWompiPaymentUseCase.execute(event);
      res.status(200).json({ received: true });
    } catch (err) {
      next(err);
    }
  };
}
