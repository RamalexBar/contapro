import { describe, expect, it } from "vitest";
import type { AuditService } from "../../../audit/application/audit.service";
import type { PostNoteJournalEntryUseCase } from "../../../accounting/application/use-cases/post-note-journal-entry.use-case";
import type { IAccountReceivableRepository } from "../../../collections/domain/account-receivable.repository";
import type { GenerateElectronicCreditNoteUseCase } from "../../../electronic-invoicing/application/use-cases/generate-electronic-credit-note.use-case";
import type { CreateCreditNoteData, ICreditNoteRepository } from "../../../pos/credit-note/domain/credit-note.repository";
import type { IManualInvoiceRepository, ManualInvoiceRecord } from "../../domain/manual-invoice.repository";
import { VoidManualInvoiceUseCase } from "./void-manual-invoice.use-case";

const INVOICE: ManualInvoiceRecord = {
  id: "mi1",
  branchId: "b1",
  customerId: null,
  createdByUserId: "u1",
  issueDate: new Date("2026-12-02"),
  subtotal: 1000,
  taxTotal: 190,
  total: 1190,
  cufe: "cufe",
  invoiceXmlUrl: null,
  createdAt: new Date("2026-12-02"),
  dueDate: null,
  journalEntryId: "je1",
  paymentForm: "CASH",
  paymentMethod: null,
  observation: null,
  items: [{ id: "i1", description: "Prueba", quantity: 1, unitPrice: 1000, taxPercent: 19, taxType: "IVA", taxAmount: 190, total: 1190 }],
};

function setup(opts: { invoice?: Partial<ManualInvoiceRecord>; einvStatus?: string | null; credited?: number; receivable?: { amount: number; balance: number; status: string } } = {}) {
  const invoice = { ...INVOICE, ...opts.invoice };
  const created: CreateCreditNoteData[] = [];
  const generated: Array<Record<string, unknown>> = [];
  const journals: Array<Record<string, unknown>> = [];
  const cancelled: string[] = [];
  const useCase = new VoidManualInvoiceUseCase(
    { findByIdOrThrow: async () => invoice } as unknown as IManualInvoiceRepository,
    {
      findByManualInvoiceId: async () =>
        opts.einvStatus === null ? null : ({ fullNumber: "FE563", status: opts.einvStatus ?? "ACCEPTED" } as never),
    },
    {
      totalCreditedForManualInvoice: async () => opts.credited ?? 0,
      create: async (data: CreateCreditNoteData) => {
        created.push(data);
        return { id: "cn1", saleId: null, returnId: null, conceptCode: data.conceptCode, amount: data.amount, reason: data.reason, status: "ISSUED", createdAt: new Date(), electronic: null };
      },
    } as unknown as ICreditNoteRepository,
    {
      findByManualInvoiceId: async () => (opts.receivable ? { id: "ar1", ...opts.receivable } : null),
      cancel: async (id: string) => {
        cancelled.push(id);
        return {} as never;
      },
    } as unknown as IAccountReceivableRepository,
    {
      execute: async (input: Record<string, unknown>) => {
        generated.push(input);
        return { fullNumber: "NC1", status: "ACCEPTED" };
      },
    } as unknown as GenerateElectronicCreditNoteUseCase,
    { execute: async (input: Record<string, unknown>) => (journals.push(input), null) } as unknown as PostNoteJournalEntryUseCase,
    { record: async () => undefined } as unknown as AuditService
  );
  return { useCase, created, generated, journals, cancelled };
}

describe("VoidManualInvoiceUseCase", () => {
  it("consumidor final: nota credito concepto 2 por el total, con los renglones de la factura, y reverso contra Caja", async () => {
    const { useCase, created, generated, journals } = setup();
    const note = await useCase.execute({ manualInvoiceId: "mi1", reason: "Factura de prueba" });

    expect(created[0]).toMatchObject({ saleId: null, manualInvoiceId: "mi1", conceptCode: "2", amount: 1190 });
    expect(generated[0]).toMatchObject({ manualInvoiceId: "mi1", saleId: null, conceptCode: "2", amount: 1190 });
    expect(generated[0]!.lines).toEqual([{ code: "L1", description: "Prueba", quantity: 1, unitPrice: 1000, taxPercent: 19, taxType: "IVA" }]);
    expect(journals[0]).toMatchObject({ kind: "CREDIT", base: 1000, tax: 190, settlement: "CASH", conceptCode: "2" });
    expect(note.electronic).toMatchObject({ fullNumber: "NC1", status: "ACCEPTED" });
  });

  it("con cliente: cancela la cuenta por cobrar y reversa contra Clientes", async () => {
    const { useCase, cancelled, journals } = setup({ invoice: { customerId: "c1", paymentForm: "CREDIT" }, receivable: { amount: 1190, balance: 1190, status: "PENDING" } });
    await useCase.execute({ manualInvoiceId: "mi1", reason: "Error en el cliente" });
    expect(cancelled).toEqual(["ar1"]);
    expect(journals[0]).toMatchObject({ settlement: "CREDIT_TO_ACCOUNT" });
  });

  it("rechaza sin emitir nada: factura no aceptada, ya anulada o con abonos", async () => {
    for (const opts of [{ einvStatus: "REJECTED" }, { einvStatus: null }, { credited: 1190 }, { invoice: { customerId: "c1", paymentForm: "CREDIT" as const }, receivable: { amount: 1190, balance: 500, status: "PARTIAL" } }]) {
      const { useCase, created, cancelled } = setup(opts);
      await expect(useCase.execute({ manualInvoiceId: "mi1", reason: "x anular" })).rejects.toThrow();
      expect(created).toHaveLength(0);
      expect(cancelled).toHaveLength(0);
    }
  });
});
