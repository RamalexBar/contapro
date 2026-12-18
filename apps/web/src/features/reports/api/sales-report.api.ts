import { apiFetch } from "../../../lib/api-client";

export type SalesGroupBy = "customer" | "product" | "seller" | "month";

export interface SalesReportRow {
  key: string;
  label: string;
  detail: string | null;
  documents: number;
  quantity: number;
  subtotal: number;
  tax: number;
  total: number;
  share: number;
}

export interface SalesReport {
  from: string;
  to: string;
  groupBy: SalesGroupBy;
  rows: SalesReportRow[];
  totals: { documents: number; quantity: number; subtotal: number; tax: number; total: number };
}

export function getSalesReport(params: { from: string; to: string; groupBy: SalesGroupBy; branchId?: string }): Promise<SalesReport> {
  const query = new URLSearchParams({ from: params.from, to: params.to, groupBy: params.groupBy });
  if (params.branchId) query.set("branchId", params.branchId);
  return apiFetch(`/reports/sales?${query.toString()}`);
}
