import { round2 } from "@erp/shared-utils";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { PostNoteJournalEntryUseCase } from "../../../accounting/application/use-cases/post-note-journal-entry.use-case";
import type { IAccountReceivableRepository } from "../../../collections/domain/account-receivable.repository";
import type { IElectronicInvoiceRepository } from "../../../electronic-invoicing/domain/electronic-invoice.repository";
import type { GenerateElectronicCreditNoteUseCase } from "../../../electronic-invoicing/application/use-cases/generate-electronic-credit-note.use-case";
import type { CreditNoteRecord, ICreditNoteRepository } from "../../../pos/credit-note/domain/credit-note.repository";
import type { IManualInvoiceRepository } from "../../domain/manual-invoice.repository";

export interface VoidManualInvoiceInput {
  manualInvoiceId: string;
  reason: string;
}

/**
 * Anula una factura de «Factura electronica» con una nota credito por el total, concepto DIAN 2
 * (anulacion de factura electronica). Antes no habia forma: las notas credito solo aceptaban ventas
 * del POS. En orden:
 * 1. Valida que la factura tenga documento electronico ACEPTADO, que no este ya anulada y que su
 *    cuenta por cobrar (si fue a credito) no tenga abonos -- todo antes de emitir nada ante la DIAN.
 * 2. Cancela la cuenta por cobrar.
 * 3. Emite la nota credito (renglones = los de la factura) y la envia por Factus / firma directa.
 * 4. Contabiliza el reverso (4175 y 2408 contra Caja o Clientes, igual que una nota credito libre).
 * Si el envio electronico falla, la nota queda emitida y se reenvia (mismo criterio no bloqueante que
 * CreateCreditNoteUseCase).
 */
export class VoidManualInvoiceUseCase {
  constructor(
    private readonly manualInvoiceRepo: IManualInvoiceRepository,
    private readonly electronicInvoiceRepo: Pick<IElectronicInvoiceRepository, "findByManualInvoiceId">,
    private readonly creditNoteRepo: ICreditNoteRepository,
    private readonly accountReceivableRepo: IAccountReceivableRepository,
    private readonly generateElectronicCreditNote: GenerateElectronicCreditNoteUseCase,
    private readonly postNoteJournal: PostNoteJournalEntryUseCase,
    private readonly audit: AuditService
  ) {}

  async execute(input: VoidManualInvoiceInput): Promise<CreditNoteRecord> {
    const invoice = await this.manualInvoiceRepo.findByIdOrThrow(input.manualInvoiceId);

    const electronic = await this.electronicInvoiceRepo.findByManualInvoiceId(invoice.id);
    if (!electronic || electronic.status !== "ACCEPTED") {
      throw new ValidationError(
        electronic
          ? `La factura ${electronic.fullNumber} no esta aceptada por la DIAN (estado ${electronic.status}): no hay nada que anular con nota credito`
          : "Esta factura no tiene documento electronico: no hay nada que anular con nota credito"
      );
    }
    if ((await this.creditNoteRepo.totalCreditedForManualInvoice(invoice.id)) > 0) {
      throw new ValidationError(`La factura ${electronic.fullNumber} ya fue anulada`);
    }

    const receivable = await this.accountReceivableRepo.findByManualInvoiceId(invoice.id);
    if (receivable && receivable.status !== "CANCELLED") {
      if (receivable.balance < receivable.amount - 0.009) {
        throw new ValidationError(`La factura ${electronic.fullNumber} ya tiene abonos en Cobranza: anule primero los pagos`);
      }
      await this.accountReceivableRepo.cancel(receivable.id);
    }

    const reason = input.reason.trim();
    const note = await this.creditNoteRepo.create({
      branchId: invoice.branchId,
      customerId: invoice.customerId,
      saleId: null,
      manualInvoiceId: invoice.id,
      conceptCode: "2",
      reason,
      amount: invoice.total,
    });
    await this.audit.record({
      action: "MANUAL_INVOICE_VOIDED",
      entityType: "ManualInvoice",
      entityId: invoice.id,
      description: `Factura ${electronic.fullNumber} anulada con nota credito por ${invoice.total}: ${reason}`,
      metadata: { creditNoteId: note.id },
    });

    let result: CreditNoteRecord = note;
    try {
      const generated = await this.generateElectronicCreditNote.execute({
        creditNoteId: note.id,
        branchId: invoice.branchId,
        customerId: invoice.customerId,
        saleId: null,
        manualInvoiceId: invoice.id,
        issueDate: note.createdAt,
        amount: note.amount,
        reason,
        conceptCode: "2",
        lines: invoice.items.map((item, i) => ({
          code: `L${i + 1}`,
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          taxPercent: item.taxPercent,
          taxType: item.taxType,
        })),
      });
      result = { ...note, electronic: { fullNumber: generated.fullNumber, status: generated.status, rejectionReason: null } };
    } catch (err) {
      await this.audit.record({
        action: "ELECTRONIC_CREDIT_NOTE_GENERATION_FAILED",
        entityType: "CreditNote",
        entityId: note.id,
        description: `No se pudo generar la nota credito electronica de anulacion: ${(err as Error).message}`,
        metadata: {},
      });
    }

    // De contado la factura se registro contra Caja; a credito, contra Clientes (1305).
    if (invoice.journalEntryId) {
      try {
        await this.postNoteJournal.execute({
          kind: "CREDIT",
          noteId: note.id,
          branchId: invoice.branchId,
          date: note.createdAt,
          base: round2(invoice.subtotal),
          tax: round2(invoice.taxTotal),
          conceptCode: "2",
          settlement: invoice.paymentForm === "CREDIT" ? "CREDIT_TO_ACCOUNT" : "CASH",
          description: `Anulacion factura ${electronic.fullNumber}: ${reason}`,
        });
      } catch (err) {
        await this.audit.record({
          action: "NOTE_ACCOUNTING_FAILED",
          entityType: "CreditNote",
          entityId: note.id,
          description: `No se pudo contabilizar la anulacion: ${(err as Error).message}`,
        });
      }
    }
    return result;
  }
}
