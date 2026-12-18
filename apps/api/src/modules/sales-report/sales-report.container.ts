import { PrismaSalesLinesReader } from "./infrastructure/prisma-sales-lines.reader";
import { GetSalesReportUseCase } from "./application/use-cases/get-sales-report.use-case";
import { SalesReportController } from "./interfaces/sales-report.controller";

export const salesReportController = new SalesReportController(new GetSalesReportUseCase(new PrismaSalesLinesReader()));
