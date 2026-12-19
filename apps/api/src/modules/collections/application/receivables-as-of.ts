import { round2 } from "@erp/shared-utils";

/** Una cuenta por cobrar con todo lo necesario para saber su saldo a cualquier fecha. */
export interface ReceivableHistory {
  id: string;
  customerId: string;
  documentLabel: string;
  issueDate: Date;
  dueDate: Date;
  amount: number;
  status: string;
  payments: { amount: number; paidAt: Date; status: string; method: string }[];
}

export interface ReceivableAsOfRow {
  id: string;
  customerId: string;
  documentLabel: string;
  issueDate: string;
  dueDate: string;
  amount: number;
  /** Abonos y ajustes de cartera registrados hasta la fecha de corte. */
  paid: number;
  balance: number;
  daysOverdue: number;
}

const DAY = 86_400_000;
/** aaaa-mm-dd en Colombia (UTC-5 fijo). */
const bogotaDay = (d: Date) => new Date(d.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * Cartera a una fecha de corte (como en Siigo): cada factura emitida hasta esa fecha con el saldo
 * que tenia ese dia (valor menos abonos y ajustes registrados hasta el corte, sin contar pagos en
 * linea pendientes o fallidos) y sus dias de mora a esa fecha. Las cuentas anuladas no salen
 * (no se guarda cuando se anularon).
 *
 * @param cutoffEnd fin del dia de corte (23:59:59 en Bogota)
 */
export function buildReceivablesAsOf(cutoffEnd: Date, receivables: ReceivableHistory[]): ReceivableAsOfRow[] {
  const cutoffDay = bogotaDay(cutoffEnd);
  const rows: ReceivableAsOfRow[] = [];
  for (const r of receivables) {
    if (r.status === "CANCELLED" || r.issueDate > cutoffEnd) continue;
    const paid = round2(r.payments.filter((p) => p.status === "REGISTERED" && p.paidAt <= cutoffEnd).reduce((s, p) => s + p.amount, 0));
    const balance = round2(r.amount - paid);
    if (balance <= 0) continue;
    // El vencimiento se guarda como fecha (medianoche UTC): se toma tal cual, sin pasarlo a hora Colombia.
    const dueDay = r.dueDate.toISOString().slice(0, 10);
    rows.push({
      id: r.id,
      customerId: r.customerId,
      documentLabel: r.documentLabel,
      issueDate: bogotaDay(r.issueDate),
      dueDate: dueDay,
      amount: r.amount,
      paid,
      balance,
      daysOverdue: Math.max(0, Math.round((Date.parse(cutoffDay) - Date.parse(dueDay)) / DAY)),
    });
  }
  return rows.sort((a, b) => b.daysOverdue - a.daysOverdue || a.documentLabel.localeCompare(b.documentLabel));
}
