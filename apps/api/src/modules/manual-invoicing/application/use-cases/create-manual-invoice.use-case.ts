import { calculateTax, round2 } from "@erp/shared-utils";
import { getTenantContext } from "../../../../shared/context/request-context";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { ICompanyProfileRepository } from "../../../company/domain/company-profile.repository";
import { isCompanyProfileComplete } from "../../../company/application/is-company-profile-complete";
import type { GenerateElectronicInvoiceUseCase } from "../../../electronic-invoicing/application/use-cases/generate-electronic-invoice.use-case";
import type { IInvoiceNumberingResolutionRepository } from "../../../electronic-invoicing/domain/invoice-numbering-resolution.repository";
import type {
  IManualInvoiceRepository,
  ManualInvoicePaymentForm,
  ManualInvoicePaymentMethod,
  ManualInvoiceRecord,
} from "../../domain/manual-invoice.repository";
import type { PostManualInvoiceJournalEntryUseCase } from "../../../accounting/application/use-cases/post-manual-invoice-journal-entry.use-case";
import type { IAccountReceivableRepository } from "../../../collections/domain/account-receivable.repository";

/** Plazo por defecto de la cuenta por cobrar de una factura manual con cliente. */
const DEFAULT_CREDIT_DAYS = 30;

export interface CreateManualInvoiceItemInput {
  description: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  /** IVA (por defecto) | INC | EXEMPT | EXCLUDED */
  taxType?: "IVA" | "INC" | "EXEMPT" | "EXCLUDED";
}

export interface CreateManualInvoiceInput {
  branchId: string;
  customerId?: string | null;
  items: CreateManualInvoiceItemInput[];
  /** Vencimiento de la cuenta por cobrar (por defecto 30 dias). Solo a credito. */
  dueDate?: Date | null;
  /** Por defecto: CREDIT con cliente, CASH sin cliente (el comportamiento de antes). CREDIT exige cliente. */
  paymentForm?: ManualInvoicePaymentForm;
  /** Medio de pago de contado. Sin el, Factus recibe el codigo generico de antes (42, consignacion). */
  paymentMethod?: ManualInvoicePaymentMethod;
  /** Observaciones de la factura (Factus `observation`, PDF). */
  observation?: string | null;
  /**
   * false = no contabiliza ni crea cuenta por cobrar. Lo usa la API publica: las facturas de un POS
   * externo ya se contabilizan con su cierre de turno, y hacerlo aqui duplicaria el ingreso.
   */
  postAccounting?: boolean;
  /** Factura que nace de una remision (Remisiones -> Facturar): al guardarla la remision queda facturada. */
  remissionId?: string;
}

/** Lo que la factura necesita de Remisiones (ver remissions.container.ts). */
export interface IInvoiceRemissionLink {
  assertInvoiceable(id: string): Promise<{ customerId: string }>;
  markInvoiced(id: string, manualInvoiceId: string): Promise<void>;
}

/**
 * Factura sin POS/producto (ver README del modulo) -- plantilla directa del bloque de computo de
 * items de CreateSaleUseCase, pero sin descuentos ni retenciones (fuera de alcance de esta
 * iteracion, ver README). Antes de crear nada, exige que el perfil fiscal de la empresa
 * (modules/company) este completo -- decision del usuario: sin esos datos, no se puede facturar
 * "solo con esto" como pide una empresa que no usa POS. Igual que CreateSaleUseCase, la
 * generacion de la factura electronica es no bloqueante: si falla, la factura manual queda creada
 * igual y el fallo se audita (mismo criterio "sin crash silencioso" del resto del repo).
 */
/** Lo que vuelve al crear: la factura y cómo le fue ante la DIAN, para que la pantalla no diga
 * «creada» cuando el documento electrónico no salió. */
export interface CreatedManualInvoice extends ManualInvoiceRecord {
  electronic: { fullNumber: string; status: string } | null;
  electronicError: string | null;
}

export class CreateManualInvoiceUseCase {
  constructor(
    private readonly manualInvoiceRepo: IManualInvoiceRepository,
    private readonly companyProfileRepo: ICompanyProfileRepository,
    private readonly generateElectronicInvoice: GenerateElectronicInvoiceUseCase,
    private readonly audit: AuditService,
    private readonly postJournalEntry: PostManualInvoiceJournalEntryUseCase,
    private readonly accountReceivableRepo: IAccountReceivableRepository,
    /** Opcional (los specs viejos no lo pasan): si viene, se exige una resolucion DIAN vigente antes de guardar. */
    private readonly numberingResolutionRepo?: IInvoiceNumberingResolutionRepository,
    private readonly remissions?: IInvoiceRemissionLink
  ) {}

  async execute(input: CreateManualInvoiceInput): Promise<CreatedManualInvoice> {
    const ctx = getTenantContext();

    const company = await this.companyProfileRepo.findByIdOrThrow(ctx.companyId);
    const { complete, missingFields } = isCompanyProfileComplete(company);
    if (!complete) {
      throw new ValidationError(
        `Completa los datos fiscales de la empresa antes de crear una factura manual (faltan: ${missingFields.join(", ")})`
      );
    }

    if (input.items.length === 0) {
      throw new ValidationError("La factura debe tener al menos una linea");
    }
    // Sin resolucion de numeracion la factura electronica no puede salir nunca (ni reenviandola), y
    // guardarla igual dejaria ingreso y cuenta por cobrar contabilizados sin documento legal.
    if (this.numberingResolutionRepo) await this.assertCanIssue(input.branchId);
    const paymentForm: ManualInvoicePaymentForm = input.paymentForm ?? (input.customerId ? "CREDIT" : "CASH");
    if (paymentForm === "CREDIT" && !input.customerId) {
      throw new ValidationError("Una factura a credito necesita un cliente (queda en Cuentas por cobrar a su nombre)");
    }
    const paymentMethod = paymentForm === "CASH" ? (input.paymentMethod ?? null) : null;
    if (input.remissionId) {
      if (!this.remissions) throw new ValidationError("Facturar remisiones no está disponible aquí");
      const remission = await this.remissions.assertInvoiceable(input.remissionId);
      if (remission.customerId !== input.customerId) throw new ValidationError("La factura de una remisión debe ser al mismo cliente de la remisión");
    }
    const observation = input.observation?.trim() || null;

    let subtotal = 0;
    let taxTotal = 0;
    let total = 0;
    const items = input.items.map((item) => {
      const lineSubtotal = round2(item.unitPrice * item.quantity);
      const taxAmount = calculateTax(lineSubtotal, item.taxPercent);
      const lineTotal = round2(lineSubtotal + taxAmount);
      subtotal = round2(subtotal + lineSubtotal);
      taxTotal = round2(taxTotal + taxAmount);
      total = round2(total + lineTotal);
      return {
        description: item.description,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        taxPercent: item.taxPercent,
        taxType: item.taxType ?? "IVA",
        taxAmount,
        total: lineTotal,
      };
    });

    const issueDate = new Date();
    const invoice = await this.manualInvoiceRepo.create({
      branchId: input.branchId,
      customerId: input.customerId ?? null,
      createdByUserId: ctx.userId,
      issueDate,
      subtotal,
      taxTotal,
      total,
      dueDate: paymentForm === "CREDIT" ? (input.dueDate ?? new Date(issueDate.getTime() + DEFAULT_CREDIT_DAYS * 86_400_000)) : null,
      paymentForm,
      paymentMethod,
      observation,
      items,
    });

    await this.audit.record({
      action: "MANUAL_INVOICE_CREATED",
      entityType: "ManualInvoice",
      entityId: invoice.id,
      description: `Factura manual creada por ${total}`,
      metadata: { total },
    });

    if (input.remissionId) await this.remissions!.markInvoiced(input.remissionId, invoice.id);

    if (input.postAccounting !== false) await this.postAccountingAndReceivable(invoice, items);

    let electronic: CreatedManualInvoice["electronic"] = null;
    let electronicError: string | null = null;
    try {
      const generated = await this.generateElectronicInvoice.execute({
        source: { type: "manual", manualInvoiceId: invoice.id },
        branchId: invoice.branchId,
        customerId: invoice.customerId,
        issueDate,
        subtotal,
        taxTotal,
        total,
        items: items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          taxPercent: item.taxPercent,
          taxType: item.taxType,
          taxAmount: item.taxAmount,
          total: item.total,
        })),
        withholdingTaxes: [],
        // Forma y medio de pago que van a la DIAN: a credito con su vencimiento, o contado por el medio
        // elegido. Solo si el llamador eligio la forma (la web siempre; la API publica no, y sigue igual).
        payments: !input.paymentForm
          ? undefined
          : paymentForm === "CREDIT"
            ? [{ method: "CREDIT", amount: total }]
            : paymentMethod
              ? [{ method: paymentMethod, amount: total }]
              : undefined,
        dueDate: invoice.dueDate,
        observation: observation ?? undefined,
      });
      electronic = { fullNumber: generated.fullNumber, status: generated.status };
    } catch (err) {
      electronicError = (err as Error).message;
      // No bloquea (mismo criterio que CreateSaleUseCase): la factura manual queda creada sin
      // CUFE, recuperable via reenvio manual despues.
      await this.audit.record({
        action: "ELECTRONIC_INVOICE_GENERATION_FAILED",
        entityType: "ManualInvoice",
        entityId: invoice.id,
        description: `No se pudo generar la factura electronica de la factura manual ${invoice.id}: ${(err as Error).message}`,
        metadata: {},
      });
    }

    return { ...invoice, electronic, electronicError };
  }

  private async assertCanIssue(branchId: string): Promise<void> {
    const now = new Date();
    const resolutions = await this.numberingResolutionRepo!.list();
    const usable = resolutions.some(
      (r) =>
        r.documentType === "FACTURA_VENTA" &&
        r.isActive &&
        r.validFrom <= now &&
        r.validUntil >= now &&
        (r.branchId === null || r.branchId === branchId)
    );
    if (!usable) {
      throw new ValidationError(
        "Esta empresa todavía no puede emitir factura electrónica: falta una resolución de numeración DIAN vigente (Configuración > Facturación electrónica). La factura no se guardó."
      );
    }
  }

  /**
   * Comprobante (ingreso, IVA, impuesto al consumo) y, si tiene cliente, la cuenta por cobrar que se
   * abona en Cobranza. Sin cliente se asume de contado. No bloquea: si falla (ej. el mes esta
   * cerrado), la factura queda creada y el motivo en Auditoria.
   */
  private async postAccountingAndReceivable(invoice: ManualInvoiceRecord, items: Array<{ taxType: string; taxAmount: number }>): Promise<void> {
    try {
      const incTotal = round2(items.filter((i) => i.taxType === "INC").reduce((s, i) => s + i.taxAmount, 0));
      const entry = await this.postJournalEntry.execute({
        manualInvoiceId: invoice.id,
        branchId: invoice.branchId,
        date: invoice.issueDate,
        subtotal: invoice.subtotal,
        ivaTotal: round2(invoice.taxTotal - incTotal),
        incTotal,
        onCredit: invoice.paymentForm === "CREDIT",
        description: `Factura manual ${invoice.id.slice(0, 8)}`,
      });
      if (entry) {
        await this.manualInvoiceRepo.setJournalEntryId(invoice.id, entry.id);
        invoice.journalEntryId = entry.id;
      }
      if (invoice.paymentForm === "CREDIT" && invoice.customerId && invoice.dueDate) {
        await this.accountReceivableRepo.create({ customerId: invoice.customerId, manualInvoiceId: invoice.id, amount: invoice.total, dueDate: invoice.dueDate });
      }
      await this.audit.record({
        action: "MANUAL_INVOICE_POSTED",
        entityType: "ManualInvoice",
        entityId: invoice.id,
        description: `Factura manual contabilizada${entry ? ` (comprobante #${entry.number})` : ""}${invoice.paymentForm === "CREDIT" ? ", con cuenta por cobrar" : ", de contado"}`,
      });
    } catch (err) {
      await this.audit.record({
        action: "MANUAL_INVOICE_ACCOUNTING_FAILED",
        entityType: "ManualInvoice",
        entityId: invoice.id,
        description: `No se pudo contabilizar la factura manual: ${(err as Error).message}`,
      });
    }
  }
}
