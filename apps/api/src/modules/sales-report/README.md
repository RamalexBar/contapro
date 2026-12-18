# Informes de ventas (2026-12-18)

`GET /reports/sales?from=AAAA-MM-DD&to=AAAA-MM-DD&groupBy=customer|product|seller|month&branchId=` (permiso
**sale.read**: solo ventas, sin costos). Equivale a «Ventas por cliente / por producto / por vendedor» y «Comparativo de
ventas por mes» de Siigo. Para cada grupo: documentos, cantidad, subtotal (sin IVA, con descuentos), IVA, total y
participación; más los totales.

Fuentes (`infrastructure/prisma-sales-lines.reader.ts`):

- **Punto de venta**: ventas `COMPLETED`/`RETURNED_*` por fecha de la venta; devoluciones del periodo restan la parte
  proporcional de su línea; notas crédito libres (sin devolución) se reparten proporcionalmente entre las líneas.
- **Factura electrónica**: solo las **aceptadas** por la DIAN, por fecha de emisión. La anulación (nota crédito de la
  factura) resta la factura completa en la fecha de la nota, así un mes ya cerrado no cambia.
- Las líneas de la factura electrónica son libres (no son productos del inventario): por producto se agrupan por
  descripción, aparte de los productos del POS.

Límite conocido: el historial traído de Siigo (comprobantes contables, ver `modules/accounting`) no tiene líneas de
venta, así que no aparece aquí; ese historial se consulta en el balance de prueba por tercero (cuentas 41xx).

El agrupado es una función pura con pruebas (`application/build-sales-report.ts`). En la web: Reportes → Ventas.
