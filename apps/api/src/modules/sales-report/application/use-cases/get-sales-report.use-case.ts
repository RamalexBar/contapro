import type { ISalesLinesReader, SalesFilter } from "../../domain/sales-report.reader";
import { buildSalesReport, type SalesGroupBy, type SalesReport } from "../build-sales-report";

export class GetSalesReportUseCase {
  constructor(private readonly reader: ISalesLinesReader) {}

  async execute(filter: SalesFilter & { groupBy: SalesGroupBy }): Promise<SalesReport> {
    return buildSalesReport(await this.reader.listLines(filter), filter.groupBy);
  }
}
