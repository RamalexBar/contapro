import { round2 } from "@erp/shared-utils";
import { ValidationError } from "../../../../shared/errors/app-error";
import type { IChartOfAccountsRepository } from "../../domain/chart-of-accounts.repository";
import type { JournalEntryRecord } from "../../domain/journal-entry.repository";
import type { WithholdingType } from "../../domain/withholding-concept.repository";
import { CreateJournalEntryUseCase } from "./create-journal-entry.use-case";
import { PostJournalEntryUseCase } from "./post-journal-entry.use-case";
import type { RetefuenteAccount } from "../retefuente-accounts";

const STANDARD_ACCOUNTS = {
  inventario: { code: "1435", name: "Inventarios - mercancias no fabricadas por la empresa", type: "ASSET" as const },
  // Misma cuenta que usa PostSaleJournalEntryUseCase para el IVA generado: el PUC colombiano
  // netea IVA generado (credito) e IVA descontable (debito) en la cuenta 2408.
  ivaPorPagar: { code: "2408", name: "Impuesto sobre las ventas por pagar", type: "LIABILITY" as const },
  proveedores: { code: "2205", name: "Proveedores nacionales", type: "LIABILITY" as const },
  // Retenciones que la EMPRESA (compradora) le practica a este proveedor: a diferencia de
  // ventas, aqui Contapro es quien retiene, por eso son PASIVO (plata que debe declarar/pagar a
  // la DIAN), no activo como en post-sale-journal-entry.use-case.ts. ReteIVA y ReteICA: una cuenta
  // fija por tipo. Retefuente: 236540 solo si no llega retefuenteByAccount (callers viejos); si
  // llega, cada concepto va a su subcuenta 2365xx (ver retefuente-accounts.ts).
  retefuentePorPagar: { code: "236540", name: "Retencion en la fuente por pagar", type: "LIABILITY" as const },
  reteicaPorPagar: { code: "236801", name: "Retencion de ICA por pagar", type: "LIABILITY" as const },
  reteivaPorPagar: { code: "236705", name: "Retencion de IVA por pagar", type: "LIABILITY" as const },
};

/** Donde queda la retencion de IVA que la empresa le practica a un proveedor (la lee el Resumen de IVA). */
export const VAT_WITHHELD_BY_US_ACCOUNT_CODE = STANDARD_ACCOUNTS.reteivaPorPagar.code;

const WITHHOLDING_ACCOUNT_KEY: Record<WithholdingType, "retefuentePorPagar" | "reteicaPorPagar" | "reteivaPorPagar"> = {
  RETEFUENTE: "retefuentePorPagar",
  RETEICA: "reteicaPorPagar",
  RETEIVA: "reteivaPorPagar",
};

export interface PurchaseJournalEntryInput {
  purchaseId: string;
  branchId: string;
  date: Date;
  invoiceNumber: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  retentionTotal: number;
  withholdingsByType: Record<WithholdingType, number>;
  /** Retefuente por subcuenta del PUC (ver sumRetefuenteByAccount); reemplaza la linea unica de 236540. */
  retefuenteByAccount?: Array<{ account: RetefuenteAccount; amount: number }>;
  // Multi-moneda informativa (item 33 de docs/ALCANCE.md) -- ver post-sale-journal-entry.use-case.ts.
  currency?: string;
  exchangeRate?: number;
  // Si la compra es un servicio (no mercancia), la cuenta de gasto correspondiente en vez de
  // Inventario -- ver create-purchase.use-case.ts / public-api/README.md.
  destinationAccount?: { code: string; name: string };
  /**
   * Varias cuentas de costo o gasto (renglones tipo Siigo): un debito por cuenta. Tiene prioridad
   * sobre destinationAccount y sus montos deben sumar el subtotal.
   */
  destinationLines?: Array<{ account: { code: string; name: string }; amount: number; description: string }>;
  /** Cuenta por pagar elegida en la compra (ej. 233595 Otros costos y gastos por pagar); sin ella, 2205. */
  payableAccountId?: string | null;
  /**
   * Cuentas cambiadas a mano en «Ver contabilizacion» (como Siigo): clave del renglon (ver
   * PurchaseEntryLine.key) -> id de la cuenta. Solo cambia la cuenta, nunca los valores.
   */
  accountOverrides?: Record<string, string>;
}

/** Renglon del comprobante de la compra, con su cuenta, tal como se mostraria antes de guardarlo. */
export interface PurchaseEntryLine {
  /** Clave estable del renglon (gasto:0, iva, pagar, ret:RETEICA, ret:236525...) para cambiarle la cuenta. */
  key: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description: string;
}

type AccountRef = { id: string; code: string; name: string };

/**
 * Contabiliza una compra registrada: debito Inventario (base) -- o la cuenta de
 * `destinationAccount` si la compra es un servicio, no mercancia -- + IVA descontable, credito
 * Proveedores nacionales por el NETO de retencion (lo que realmente se le debe al proveedor,
 * ver PrismaPurchaseRepository) + las retenciones practicadas (pasivo a favor de la DIAN, ver
 * STANDARD_ACCOUNTS arriba). `total` sigue siendo el bruto legal de la factura del proveedor.
 * Las cuentas estandar se crean solas la primera vez (upsertByCode).
 */
export class PostPurchaseJournalEntryUseCase {
  constructor(
    private readonly accountRepo: IChartOfAccountsRepository,
    private readonly createEntry: CreateJournalEntryUseCase,
    private readonly postEntry: PostJournalEntryUseCase
  ) {}

  async execute(input: PurchaseJournalEntryInput): Promise<JournalEntryRecord | null> {
    if (input.total === 0) return null;

    const lines = await this.buildLines(input);
    const currency = input.currency ?? "COP";
    const exchangeRate = input.exchangeRate ?? 1;
    const description =
      currency === "COP"
        ? `Compra factura ${input.invoiceNumber}`
        : `Compra factura ${input.invoiceNumber} (${currency} ${round2(input.total / exchangeRate)} @ TRM ${exchangeRate})`;

    const entry = await this.createEntry.execute({
      branchId: input.branchId,
      date: input.date,
      description,
      type: "PURCHASE",
      sourceType: "Purchase",
      sourceId: input.purchaseId,
      lines: lines.map(({ accountId, debit, credit, description: lineDescription }) => ({ accountId, debit, credit, description: lineDescription })),
    });

    return this.postEntry.execute(entry.id);
  }

  /**
   * Los renglones del comprobante sin guardar nada (fuera de crear las cuentas estandar que falten):
   * lo usa «Ver contabilizacion» antes de crear la compra y execute() al crearla, asi lo que se ve
   * es exactamente lo que queda.
   */
  async buildLines(input: Omit<PurchaseJournalEntryInput, "purchaseId" | "branchId" | "date">): Promise<PurchaseEntryLine[]> {
    const accounts = await this.ensureAccounts();
    const netTotal = round2(input.total - input.retentionTotal);
    const destination = input.destinationAccount
      ? await this.accountRepo.resolvePostingAccount({ ...input.destinationAccount, type: "EXPENSE" })
      : accounts.inventario;
    const debitLines = input.destinationLines?.length
      ? await Promise.all(
          input.destinationLines.map(async (line, i) =>
            this.line(`gasto:${i}`, await this.accountRepo.resolvePostingAccount({ ...line.account, type: "EXPENSE" }), round2(line.amount), 0, line.description.slice(0, 200) || "Gasto")
          )
        )
      : [this.line("gasto:0", destination, input.subtotal, 0, input.destinationAccount ? "Gasto" : "Inventario")];
    const payable = input.payableAccountId ? await this.accountRepo.findByIdOrThrow(input.payableAccountId) : accounts.proveedores;

    const bySubaccount = input.retefuenteByAccount;
    const withholdingLines = (Object.entries(input.withholdingsByType) as [WithholdingType, number][])
      .filter(([type]) => !(type === "RETEFUENTE" && bySubaccount))
      .map(([type, amount]) => this.line(`ret:${type}`, accounts[WITHHOLDING_ACCOUNT_KEY[type]], 0, round2(amount), `Retencion practicada al proveedor (${type})`));
    for (const { account, amount } of bySubaccount ?? []) {
      const resolved = await this.accountRepo.resolvePostingAccount(account);
      withholdingLines.push(this.line(`ret:${account.code}`, resolved, 0, round2(amount), "Retencion practicada al proveedor (RETEFUENTE)"));
    }

    const lines = [
      ...debitLines,
      this.line("iva", accounts.ivaPorPagar, input.taxTotal, 0, "IVA descontable"),
      this.line("pagar", payable, 0, netTotal, "Cuenta por pagar"),
      ...withholdingLines,
    ].filter((line) => line.debit > 0 || line.credit > 0);
    return this.applyOverrides(lines, input.accountOverrides);
  }

  private line(key: string, account: AccountRef, debit: number, credit: number, description: string): PurchaseEntryLine {
    return { key, accountId: account.id, accountCode: account.code, accountName: account.name, debit, credit, description };
  }

  private async applyOverrides(lines: PurchaseEntryLine[], overrides: Record<string, string> | undefined): Promise<PurchaseEntryLine[]> {
    const entries = Object.entries(overrides ?? {});
    for (const [key] of entries) {
      if (!lines.some((line) => line.key === key)) {
        throw new ValidationError("La contabilizacion cambio desde que la reviso (cambio un valor o una retencion): oprima otra vez «Ver contabilizacion»");
      }
    }
    return Promise.all(
      lines.map(async (line) => {
        const accountId = overrides?.[line.key];
        if (!accountId || accountId === line.accountId) return line;
        // findByIdOrThrow filtra por empresa: no se puede usar una cuenta de otro tenant.
        const account = await this.accountRepo.findByIdOrThrow(accountId);
        if (!account.isActive || !account.acceptsEntries) {
          throw new ValidationError(`La cuenta ${account.code} ${account.name} no recibe movimientos: elija una subcuenta`);
        }
        return { ...line, accountId: account.id, accountCode: account.code, accountName: account.name };
      })
    );
  }

  private async ensureAccounts() {
    const entries = await Promise.all(
      Object.entries(STANDARD_ACCOUNTS).map(async ([key, def]) => {
        const account = await this.accountRepo.resolvePostingAccount(def);
        return [key, account] as const;
      })
    );
    return Object.fromEntries(entries) as Record<keyof typeof STANDARD_ACCOUNTS, Awaited<ReturnType<IChartOfAccountsRepository["resolvePostingAccount"]>>>;
  }
}
