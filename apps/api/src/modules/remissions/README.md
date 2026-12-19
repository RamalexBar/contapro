# Remisiones (2026-12-18)

Como en Siigo (Ventas → Remisiones): la mercancía sale hoy con su documento y se factura después.

- `POST /remissions` (`sale.create`): cliente, fecha, sucursal y líneas. Las líneas con `productId`
  descuentan el inventario de la sucursal al costo PEPS, todo o nada (`PrismaDocumentStockIssuer`,
  kardex con `referenceType: "Remission"`), y se contabiliza Costo de ventas 6135 / Inventarios 1435
  (`PostInventoryJournalEntryUseCase`, kind `COST_OF_SALES`). Las líneas libres (transporte,
  servicios) no tocan inventario. Consecutivo por empresa: RM-1, RM-2...
- `GET /remissions`, `GET /remissions/:id` (`sale.read`).
- Facturar: la web abre la factura electrónica con `?remissionId=`, llena cliente y líneas, y la
  factura se guarda con `remissionId` (`CreateManualInvoiceUseCase` valida que esté pendiente y sea
  del mismo cliente, y la marca `INVOICED`). La factura reconoce el ingreso; el costo ya quedó con la
  remisión.
- `POST /remissions/:id/cancel` (`sale.cancel`): solo pendientes. La mercancía vuelve al mismo
  costo unitario con que salió y se reversa el asiento (`COST_OF_SALES_RETURN`). Una remisión
  facturada se corrige anulando la factura con nota crédito.
- Impresión desde el navegador (con espacio para firma de quien recibe); no hay PDF del servidor.

**Limitaciones:** no se factura parcialmente (una remisión = una factura, completa); no se pueden
juntar varias remisiones en una factura; la factura nacida de una remisión se probó solo hasta el
formulario (guardar emite ante la DIAN).
