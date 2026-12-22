# Modulo: Proveedores / Compras

Estado: **CRUD de proveedores, orden de compra (crear -> enviar -> recibir parcial/total),
recepcion de mercancia con impacto real en inventario (stock, lotes, costo), registro directo de
factura de compra (con contabilizacion automatica), abonos a cuentas por pagar (con su propio
comprobante contable, reversables al cancelar) y cancelacion de una compra con o sin abonos, todo
implementado. Consumo FIFO real (modulo POS) documentado abajo.

## Modelos (`packages/database/prisma/schema/suppliers.prisma`)

- `Supplier` — datos del proveedor (NIT, contacto).
- `PurchaseOrder` + `PurchaseOrderItem` — orden de compra. `PurchaseOrderItem` no tiene una
  columna de "cantidad recibida": se deriva agregando `GoodsReceiptItem` de todas las recepciones
  hechas contra la orden (`IPurchaseOrderRepository.findByIdOrThrow`).
- `GoodsReceipt` + `GoodsReceiptItem` — recepcion de mercancia, opcionalmente ligada a una
  `PurchaseOrder` (`purchaseOrderId` nullable — tambien se puede recibir mercancia sin orden
  previa).
- `Purchase` — factura de compra. Tiene `subtotal`/`taxTotal`/`total` y `journalEntryId` (guarda
  el comprobante contable que la registro, para poder anularlo si la compra se cancela).
  **`PurchaseOrder`/`GoodsReceipt` y `Purchase` NO se enlazan entre si** (sin FK cruzada) — son
  flujos paralelos que comparten solo `supplierId`: recibir mercancia impacta inventario,
  registrar la factura impacta lo financiero, cada uno independiente.
- `AccountPayable` + `SupplierPayment` — cuentas por pagar y sus abonos.

## Implementado

1. CRUD basico de proveedores: `POST /suppliers` y `GET /suppliers` (permiso `suppliers.manage`
   / `suppliers.read`).
2. `POST /purchases`: registra una factura de compra directamente (sin pasar por orden de
   compra ni recepcion de mercancia), crea su `AccountPayable` a termino completo y genera y
   contabiliza el comprobante correspondiente
   (`modules/accounting/application/use-cases/post-purchase-journal-entry.use-case.ts`):
   debito Inventario + IVA descontable, credito Proveedores nacionales. Guarda el id del
   comprobante en `Purchase.journalEntryId`.
3. `POST /purchases/:id/cancel`: marca la compra y su `AccountPayable` como `CANCELLED` y anula
   el comprobante contable (`VoidJournalEntryUseCase`, generico, reusado tal cual). Si la cuenta
   por pagar ya tiene abonos (iteracion 16), primero los reversa (ver punto 9) antes de
   cancelar la compra.
4. Orden de compra: `POST /purchase-orders` (crea en `DRAFT`, total calculado del lado del
   servidor sumando `quantity*unitCost` por item — a diferencia de `Purchase`, que refleja una
   factura externa con su propio total a reconciliar), `GET /purchase-orders`,
   `GET /purchase-orders/:id` (incluye `receivedQuantity` por item), `POST
   /purchase-orders/:id/send` (`DRAFT -> SENT`).
5. Recepcion de mercancia: `POST /goods-receipts` (`receiveGoods.use-case.ts`) crea el
   `GoodsReceipt` y, por cada item, llama a `IStockRepository.receiveGoods` (nuevo metodo en
   `modules/inventory/stock`) que:
   - Suma la cantidad en `ProductBranchStock` de la sucursal que recibe.
   - Crea un `StockMovement` tipo `PURCHASE_IN` referenciando el `GoodsReceipt` de origen.
   - Crea un `Batch` si `Product.tracksBatches` (con `expirationDate`/`batchNumber` si vienen).
   - Recalcula `Product.currentCost` segun `Product.costMethod`:
     - `AVERAGE` (default): **promedio ponderado real** contra las existencias previas en TODAS
       las sucursales (`Product.currentCost` es un solo valor por toda la empresa, no por
       sucursal) — `(cantidadPrevia*costoActual + cantidadRecibida*costoRecibido) /
       (cantidadPrevia+cantidadRecibida)`.
     - `LAST`: se fija al costo del ultimo recibo, sin ponderar.
     - `FIFO`: el calculo de ENTRADA (este paso, al recibir mercancia) se sigue haciendo igual
       que `AVERAGE` a proposito -- `Product.currentCost` es un valor agregado usado tambien
       fuera de FIFO (transferencias, ajustes), no tiene sentido que sea "el costo del proximo
       lote" hasta que efectivamente se consuma. El consumo real (agotar lotes en orden de
       entrada al vender) esta en el modulo POS, ver punto 8 mas abajo.
   - **Hallazgo corregido**: antes de este trabajo, ninguna entrada de stock (ni siquiera la
     entrada manual, `RegisterStockEntryUseCase`) actualizaba `Product.currentCost` — el campo
     solo se movia a mano via `UpdateProductPriceUseCase`. Este es el primer codigo que calcula
     costo promedio real.
   - Si la recepcion referencia una `PurchaseOrder`, recalcula su estado comparando cantidad
     recibida acumulada vs pedida por item: `RECEIVED` si todo esta completo, `PARTIALLY_RECEIVED`
     si algo si y algo no.
   - **Limitacion conocida**: crear el `GoodsReceipt` y aplicar el impacto en inventario son dos
     llamadas separadas (no una transaccion distribuida) — mismo criterio que ya acepta este
     codebase para `CreatePurchaseUseCase`/contabilizacion. Si el segundo paso falla, el
     `GoodsReceipt` ya quedo creado sin impacto en stock.
   - `GET /goods-receipts`, `GET /goods-receipts/:id`.
6. Abonos: `GET /accounts-payable` (filtro opcional `?status=`), `POST
   /accounts-payable/:id/payments` (`RegisterSupplierPaymentUseCase`) — valida `amount <= balance`
   **dentro de la transaccion** (mismo criterio que `PrismaStockMovementRepository.adjust()` usa
   para no dejar el inventario en negativo, evita que dos abonos concurrentes sobregiren el
   saldo), actualiza `balance`/`status` (`PARTIAL`/`PAID`), crea el `SupplierPayment`, y
   contabiliza (`PostSupplierPaymentJournalEntryUseCase`, accounting): debito Proveedores
   nacionales, credito Caja general (metodo `CASH`) o Bancos (cualquier otro metodo).
7. Auditoria: `SUPPLIER_CREATED`, `PURCHASE_REGISTERED`, `PURCHASE_ORDER_CREATED`,
   `PURCHASE_ORDER_SENT`, `GOODS_RECEIPT_REGISTERED`, `SUPPLIER_PAYMENT_REGISTERED`,
   `PURCHASE_CANCELLED`, `SUPPLIER_PAYMENT_REVERSED` (iteracion 16).
8. UI web (proveedores, compras, ordenes de compra) agregada en la iteracion 13.
9. **Reversar abonos al cancelar una compra** (iteracion 16, `cancel-purchase.use-case.ts`):
   `SupplierPayment` ahora tiene `status` (`REGISTERED`/`REVERSED`, migracion
   `20260731203916_add_supplier_payment_status`). Si `AccountPayable.balance !== amount` al
   cancelar, `IAccountPayableRepository.reverseAllPayments` marca `REVERSED` todos los abonos
   activos y restaura `balance = amount` / `status = PENDING` en una transaccion; luego, por
   cada abono reversado, se busca su comprobante contable via el nuevo
   `IJournalEntryRepository.findBySource("SupplierPayment", paymentId)` (los abonos no guardaban
   el id del comprobante como si lo hace `Purchase.journalEntryId`, asi que se ubica por
   `sourceType`/`sourceId`, igual que ya hacia `PostSupplierPaymentJournalEntryUseCase` al
   crearlo) y se anula con `VoidJournalEntryUseCase`. No reversa dinero real de caja/banco, solo
   anula los comprobantes -- igual alcance que ya tenia la cancelacion del comprobante de la
   compra misma.
10. **Retenciones al proveedor (RteFuente/ReteICA/ReteIVA)** (item 29 de `docs/ALCANCE.md`,
    conceptos definidos en `modules/accounting`, ver su README para el detalle completo):
    `POST /purchases` acepta `withholdings: [{withholdingConceptId, base}]`; `Purchase` gana
    `retentionTotal` + la relacion `PurchaseWithholding` (tarifa snapshoteada al aplicarse). El
    cambio real está en `PrismaPurchaseRepository.create()`: el `AccountPayable` que se crea
    queda **neto de retencion** desde el inicio (`amount`/`balance` = `total - retentionTotal`)
    -- por eso `RegisterSupplierPaymentUseCase` y la reversa de abonos del punto 9 de arriba no
    necesitaron ningun cambio, ya operaban solo sobre `AccountPayable.balance`. Verificado en
    vivo: compra con ReteICA, `AccountPayable` neto correcto, abono contra ese saldo neto, y
    cancelacion con reverso completo del abono y del comprobante -- los tres sin tocar código.
11. **Lectura automatica de facturas de compra con IA** (iteracion 45, `POST /purchases/extract`,
    permiso `suppliers.manage`, mismo que `POST /purchases`): el usuario sube la foto o el PDF de
    la factura del proveedor (`fileBase64` + `mediaType` en el body, hasta ~10MB reales) y
    `ExtractPurchaseInvoiceUseCase` devuelve un borrador -- proveedor/NIT, numero de factura,
    fecha, subtotal, IVA, total, moneda y una lista de `warnings` en español para lo que no se
    pudo leer con confianza -- **nunca crea el `Purchase`**, el usuario lo revisa/corrige y lo
    confirma con el `POST /purchases` de siempre (punto 2). Intenta emparejar con un proveedor ya
    existente por NIT exacto o, si no hay NIT, por nombre pero solo cuando el resultado es
    inequivoco (un unico proveedor coincide) -- con varios candidatos devuelve `null` en vez de
    adivinar, igual que el sugeridor de conciliacion bancaria (`modules/accounting/README.md`).
    Tambien sugiere `dueDate` = fecha de emision + 30 dias (mismo plazo por defecto que
    `create-purchase.use-case.ts`), editable.

    Implementado con `ClaudeInvoiceExtractionService`
    (`infrastructure/claude-invoice-extraction.service.ts`, puerto `IInvoiceExtractionService`):
    Claude API (`claude-opus-5`, vision + salida estructurada validada con Zod,
    `client.messages.parse` + `zodOutputFormat`) via el SDK oficial `@anthropic-ai/sdk`, sin
    credenciales configuradas responde `422` con mensaje claro ("ANTHROPIC_API_KEY no esta
    configurada"), mismo criterio que DIAN_*/RESEND_API_KEY/WOMPI_*/WHATSAPP_* (ver
    `config/env.ts`). **NO PROBADO contra facturas reales variadas** en este entorno -- el
    prompt/schema siguen la documentacion de la API al momento de escribir esto, sin contrastar
    contra letra manuscrita, facturas borrosas, o formatos de factura fuera de lo tipico
    colombiano. El body JSON global subio de 100kb a 20mb (`app.ts`) porque este es el primer
    endpoint de todo el proyecto que recibe un archivo -- no hay parser por ruta, se afecta toda
    la API por igual. UI conectada en `apps/web/src/features/suppliers` (boton "Leer factura
    (foto/PDF)" en el formulario de "Registrar factura de compra").

12. **Compra con productos: inventario + contabilidad en un solo paso** (item 49 de
    `docs/ALCANCE.md`, 2026-10-12). `POST /purchases` acepta `items` opcionales -- cada uno un
    `productId` existente o un `newProduct` (nombre, precio de venta, IVA, codigo de barras), con
    `quantity` y `unitCost` antes de IVA. `CreatePurchaseUseCase` valida todo antes de crear
    nada (renglones que sumen el subtotal con margen de 1 peso por renglon, productos existentes,
    codigos de barras libres, sin `destinationAccount` de servicios), crea los productos nuevos
    con `CreateProductUseCase` (referencia `PROD-0001...` con el mismo generador de la
    importacion, `inventory/product/application/sku-sequence.ts`), registra la compra y su
    comprobante como siempre, y al final llama a `ReceiveGoodsUseCase` con
    `GoodsReceipt.purchaseId` -- el mismo camino de existencias/lotes/costo promedio/kardex que la
    recepcion contra una orden de compra. Responde `goodsReceiptId` y `createdProductIds`.
    `CancelPurchaseUseCase` busca esa recepcion y, antes de tocar abonos o comprobantes, devuelve
    la mercancia con `IStockRepository.returnGoods` (una transaccion, movimientos `RETURN_OUT`,
    deshace el promedio ponderado): si alguna linea ya no tiene existencias suficientes (se vendio
    parte), la cancelacion se rechaza sin cambiar nada. La lectura con IA (punto 11) ahora tambien
    devuelve los renglones (`lines`, con `matchedProduct` por codigo de barras exacto o nombre
    inequivoco, sin adivinar entre varios). UI: "Compras -> Registrar compra" (`/purchases`, misma
    pantalla que Proveedores abierta en la pestana Compras), con buscador de productos y aviso si
    los renglones no cuadran con el subtotal. Verificado en vivo: compra con un producto existente
    y uno nuevo (existencias, costo promedio, kardex `PURCHASE_IN`, asiento 1435 = valor del
    kardex), cancelacion con devolucion y costo restaurado, cancelacion bloqueada tras vender
    parte, y la pantalla en Chrome cargando los renglones a mano. **Limitaciones**: varios pasos
    sin transaccion comun (si la compra falla despues de crear un producto nuevo, el producto
    queda creado sin existencias); `returnGoods` no descuenta el `Batch` creado para productos
    con lotes; el emparejamiento por referencia del proveedor no existe (solo codigo de barras y
    nombre), y la lectura de renglones no se ha probado con facturas reales.

## Consumo FIFO real (iteracion 16, `modules/pos/sale`)

`PrismaSaleRepository.applyCompletionSideEffects` (unico punto donde una venta completada
descuenta stock, ya sea al crearse `COMPLETED` de entrada o al autorizarse el ultimo descuento
pendiente) ahora distingue por producto:

- Si `Product.costMethod === "FIFO"` **y** `Product.tracksBatches`: consume los `Batch` del
  producto/sucursal en orden de entrada (`createdAt` asc) hasta cubrir la cantidad vendida,
  decrementando cada lote tocado. El `StockMovement` `SALE_OUT` de esa linea de venta guarda el
  **costo real ponderado** de los lotes consumidos (antes se guardaba `item.unitPrice` -- el
  precio de venta, no el costo -- para TODOS los metodos de costeo; ese comportamiento previo
  sigue igual para `AVERAGE`/`LAST`, solo se corrigio para `FIFO`). Actualiza
  `Product.currentCost` al costo del lote mas antiguo que quede disponible tras el consumo (el
  "proximo costo a vender" bajo FIFO); si no queda ninguno, lo deja igual.
- Si no hay lotes suficientes para cubrir toda la cantidad (drift entre `Batch` y
  `ProductBranchStock` por ajustes/transferencias que no tocan `Batch`), el remanente se valora
  al ultimo `Product.currentCost` conocido en vez de bloquear la venta -- este remanente tambien
  genera su propio segmento/linea (ver punto siguiente), con `batchId: null`.
- Sin `tracksBatches` (aunque `costMethod = FIFO`), no hay datos de lote para trabajar -- se
  mantiene el comportamiento anterior sin cambios (una sola linea, `batchId: null`).
- **Una linea de `StockMovement` (y su `Kardex`) por cada lote realmente consumido** (iteracion
  23, antes una sola linea agregada por item de venta): `consumeFifoBatches` devuelve un arreglo
  de segmentos (`{ batchId, quantity, unitCost }`, uno por `Batch` tocado en orden de entrada, mas
  el remanente sin lote si aplica) en vez de un solo costo ponderado; `applyCompletionSideEffects`
  crea un `StockMovement` (con `batchId` real) y decrementa `ProductBranchStock` por cada segmento,
  en vez de una decrementacion agregada + una sola linea. `Kardex` queda con saldo verdaderamente
  decreciente por cada lote consumido de una misma venta, no una sola foto del saldo final.
  **Efecto secundario que hubo que corregir**: el modulo de Devoluciones (`modules/pos/return`)
  buscaba el costo original de la venta con `stockMovement.findFirst` sobre
  `referenceType/referenceId/productId` -- con esta iteracion una venta FIFO puede generar varias
  lineas `SALE_OUT` para el mismo producto, asi que `findFirst` podia devolver el costo de un solo
  lote en vez del promedio real; se cambio a `findMany` + promedio ponderado por cantidad (ver
  `PrismaReturnRepository.create`). Verificado en vivo que una devolucion sobre una venta que
  consumio 3 lotes distintos (1@1000 + 2@1200 + 1@1500 = 4 unidades) reingresa al costo promedio
  correcto (1225), no al costo de un solo lote.
- **No se reversa** el consumo de lotes si la venta se anula despues (`CancelSaleUseCase`) --
  misma limitacion ya documentada ahi: el modulo de Devoluciones es el que ajusta stock
  explicitamente.

## Kardex (historial de saldos, iteracion 21, `modules/inventory/stock`)

El modelo `Kardex` vivia sin usar en el schema desde el scaffold inicial. Ahora cada
`StockMovement` que se crea en el sistema (los 6 puntos de escritura: entrada manual
`RegisterStockEntryUseCase`, ajuste `AdjustStockUseCase`, traslado `TransferStockUseCase` (dos
movimientos, uno por sucursal), recepcion de mercancia `receiveGoods` (este README, punto 5), alta
de producto con stock inicial (`modules/inventory/product`) y venta completada (`modules/pos/sale`,
`SALE_OUT`) — genera tambien su fila de `Kardex`, dentro de la MISMA transaccion Prisma que crea el
movimiento (`kardex-writer.ts`, funcion compartida `recordKardexEntry`).

- `GET /kardex?productId=&branchId=&from=&to=` (permiso `product.read`, reusado -- es un reporte
  de solo lectura sobre un producto, no una accion nueva que necesite su propio permiso).
- Cada fila guarda el saldo **resultante** del movimiento: `balanceQty` (saldo de
  `ProductBranchStock` de esa sucursal/producto despues del movimiento), `averageCost` (una foto
  de `Product.currentCost` en ese momento -- costo promedio ponderado, unico por empresa, no por
  sucursal) y `balanceCost = balanceQty * averageCost`. La respuesta tambien incluye
  `movementType`/`movementQuantity` (resueltos con una segunda consulta contra `StockMovement`,
  ya que `Kardex.movementId` es una referencia suelta, sin relacion de Prisma) para que cada fila
  tenga contexto de que la origino.
- **Simplificacion deliberada**: `averageCost` no se recalcula un promedio nuevo en cada fila,
  simplemente refleja `Product.currentCost` en ese instante. Para movimientos que ya recalculan
  ese campo (recepcion de mercancia con `costMethod = AVERAGE`, consumo FIFO en una venta) el
  Kardex queda exacto; para los que no lo tocan (entrada manual, ajustes, traslados) la fila
  refleja el costo que ya tenia el producto, igual que el resto de la app ya asume en esos flujos
  -- no se invento una formula de promedio por sucursal que no existe en ningun otro lado del
  codebase.
- Verificado en vivo end-to-end: entrada manual, ajuste negativo, recepcion de mercancia
  (confirmando el nuevo promedio ponderado recalculado), venta, filtro por fecha (`from`), y
  permiso (`product.read`, ya lo tiene CAJERO). El traslado entre sucursales se revisó por
  lectura de código (mismo patrón que los demás sitios, ya verificados) pero no se probó en vivo
  porque los datos de la empresa demo solo tienen una sucursal.

## Edicion de proveedores y declarante de renta (2026-11-24)

`PATCH /suppliers/:id` (permiso `suppliers.manage`, `UpdateSupplierUseCase`, audita `SUPPLIER_UPDATED` con los
campos cambiados): antes un proveedor no se podia corregir sin tocar la base, y de sus datos salen la exogena
y el documento soporte. `Supplier.incomeTaxDeclarant` cambia la tarifa de retencion (ver
`accounting/README.md`, "Bases minimas y declarante"). Web: boton Editar en Proveedores.

## Que falta implementar

1. ~~`StockMovement` por lote consumido en una venta FIFO (para trazabilidad fina)~~ --
   implementado en la iteracion 23 (ver seccion "Consumo FIFO real" arriba): cada lote consumido
   en una venta ahora genera su propia linea de `StockMovement`/`Kardex`. Sigue pendiente: `Return`
   sigue creando un lote nuevo en vez de reinsertar en el lote FIFO original exacto -- esto ya es
   posible en principio (ahora se sabe que lote salio en cada linea), pero no se implemento en
   esta iteracion porque una devolucion puede mezclar cantidades de varios `SaleItem`/lineas de
   venta distintas y reconstruir "a que lote exacto vuelve cada unidad devuelta" es una regla de
   negocio propia (ej. Ultimo Entra Primero Sale al devolver vs. reinsertar en el lote de origen)
   que no estaba definida en el alcance original.
2. ~~Devoluciones (`Return`) no restaura lotes especificos al recibir mercancia de vuelta~~ --
   implementado en la iteracion 22 (`modules/pos/return`, ver su README): ahora existe el modulo
   completo (antes no existia en absoluto, a pesar de que este README y `cancel-sale.use-case.ts`
   lo mencionaban como si ya funcionara). Restaura stock y contabiliza, pero crea un **lote
   nuevo** en vez de reinsertar en el lote FIFO original consumido (ver punto 1).

## Historial de pagos a proveedores (2026-11-27)

`GET /supplier-payments?from=&to=&supplierId=` (permiso `suppliers.read`), en Proveedores → Cuentas por pagar →
Historial de pagos a proveedores, con boton para reimprimir. El PDF muestra el NIT del proveedor y la factura abonada.

## Calidad tributaria del proveedor (2026-12-05)

Pedido de la contadora de TecniNacional. `Supplier.simpleTaxRegime`, `selfWithholder` y `largeTaxpayer`
(migracion `20261204190000_supplier_tax_status`, default false), casillas en Proveedores y columna
"Calidad tributaria". Si alguna esta marcada, `resolvePurchaseWithholding` no practica los conceptos
RETEFUENTE (la compra lo informa en `skippedWithholdings`); ReteIVA y ReteICA no cambian. La web muestra
lo mismo en la vista previa (`previewPurchaseWithholding`).

Registrar compra: el boton decia solo "Total: $..." y quedaba arriba de las retenciones, asi que no
parecia un boton de guardar. Ahora dice "Registrar compra", va al final (despues de las retenciones) y
explica por que esta deshabilitado (TRM, producto incompleto o productos que no suman el subtotal).

## Compra de servicios desde la web (2026-12-05)

En «Registrar compra» la casilla «Es un servicio o gasto, no mercancía» manda `expenseCategoryId`
(categoría de Gastos). El controlador la resuelve a `destinationAccount` (la cuenta PUC de la
categoría), ya soportado por `CreatePurchaseUseCase`/`PostPurchaseJournalEntryUseCase` desde la API
pública: débito a la cuenta de gasto en vez de 1435, IVA descontable, crédito a Proveedores y cuenta
por pagar normal (con retenciones). Sin productos de inventario. Pensado para contratos AIU,
honorarios, mantenimiento. Verificado en vivo (5195 / 2408 / 2205 + CxP).

## Documento soporte visible en Compras (2026-12-06)

- `GET /purchases` trae `supportDocument` (`fullNumber` legal de Factus si existe, `status`,
  `rejectionReason`) para las compras a proveedores no obligados a facturar.
- Web (Compras): columna «Doc. soporte» con número, estado («Aceptado DIAN» / «Rechazado» con motivo
  / «Pendiente»), y «No se generó» cuando el proveedor no factura y no hay documento (casi siempre
  falta el rango de documento soporte en Factus). Botones «PDF» y «Reenviar» (este último con
  `electronic-invoicing.manage`), usando los endpoints que ya existían
  (`/electronic-invoicing/purchases/:id/pdf` y `/resubmit`).
- Pendiente: nota de ajuste al documento soporte (corrección/anulación), como en Siigo.

## Fecha real de la compra (2026-12-15)

Para compras que se registran despues de hechas (ej. una cuenta de cobro de hace un mes):
`POST /purchases` acepta `date` (aaaa-mm-dd, opcional) y la web muestra **"Fecha de la compra"**
(hoy por defecto; la lectura con IA la llena con la fecha de la factura).

- El **comprobante contable** queda con esa fecha (ya existia `CreatePurchaseData.date`, que usa la
  API publica; ahora tambien la web).
- `CreatePurchaseUseCase` rechaza **antes de crear nada** una fecha futura (hoy en Colombia, UTC-5)
  o dentro de un **periodo contable cerrado** (antes la compra quedaba creada y el comprobante
  fallaba despues).
- **Documento soporte**: la DIAN no deja emitir con fecha pasada; el documento sale con fecha del
  envio, pero si la compra es de un dia anterior cada renglon va con
  `period: { generation_mode: "2", start_date }` (acumulado semanal, ver Factus "Documentos soporte →
  Crear y validar"). Hasta 6 dias atras la DIAN lo acepta limpio; mas antiguo igual queda valido con
  la notificacion DSFC02c ("Fecha no corresponde a una compra de acumulado semanal") -- la web lo
  avisa debajo del campo. Se guarda en la solicitud al proveedor (`operationDate`), asi "Reenviar"
  manda la misma fecha.
- Verificado: specs (payload con/sin fecha, borde de medianoche en Colombia, fecha futura, periodo
  cerrado) y en vivo contra el Postgres local (compra con fecha 2026-11-11 → asiento #84 fechado
  11/11; fecha futura rechazada). El `period` contra Factus real **no se ha probado** todavia: el
  primer documento soporte atrasado de un cliente real lo va a confirmar.

## Proveedor rapido en Registrar compra (2026-12-15)

Para compras sencillas a personas que no facturan (ej. el motocarro que bota escombros): el selector
de proveedor de "Registrar compra" tiene **"+ Proveedor nuevo (rápido, no factura)"**, que pide ahí
mismo nombre, cédula (solo números), celular, municipio (por defecto el de la empresa) y si declara
renta. Al registrar, la web crea el proveedor con el `POST /suppliers` de siempre (`documentType: CC`,
`isObligatedToInvoice: false`) y enseguida la compra, que genera el documento soporte. Si la compra
falla, el proveedor ya creado queda elegido para no duplicarlo. Solo web, sin cambios en el backend.
No hay "proveedor genérico": la DIAN exige nombre y cédula en el documento soporte. Verificado:
typecheck y en vivo contra la API local (proveedor con solo nombre/cédula/celular/municipio + compra).

El proveedor rapido tiene tambien la casilla "Regimen simple" (2026-12-15): se guarda en
`Supplier.simpleTaxRegime` y la retencion en la fuente queda en "No aplica" igual que con un
proveedor normal de regimen simple. Verificado en vivo en la web local.

## Importar proveedores desde Excel o CSV (2026-12-15)

Proveedores -> "Importar proveedores desde Excel" (`components/SupplierImportCard.tsx`,
`lib/supplier-import.ts`), mismo patron que la importacion de empleados: todo en el navegador, vista
previa fila por fila y cada proveedor se crea con el `POST /suppliers` de siempre (sin endpoint
masivo, sin cambios en el backend). Lee la plantilla propia y tambien listados de terceros
exportados de otros programas (Siigo, World Office): nombre o razon social o nombres + apellidos;
tipo de documento por sigla, nombre o codigo DIAN (31/13/22); NIT con o sin DV (se valida el DV);
municipio por codigo DANE o nombre ("Pereira - Risaralda"); responsabilidades del RUT (O-13, O-15,
O-47); filas de clientes ("Tipo de tercero" = Cliente) se omiten. Documentos ya existentes y
repetidos en el archivo se saltan. Sin columnas tributarias: NIT = obligado a facturar, cedula = no
obligado (documento soporte), todos declarantes. Arreglo comun en `lib/spreadsheet.ts`: los .csv en
UTF-8 sin BOM llegaban con tildes danadas y no se reconocian las columnas; ahora se decodifican
UTF-8 o Windows-1252. Verificado en vivo con un CSV tipo Siigo (titulos arriba, DV errado detectado,
cliente omitido, municipios 66001/66170 resueltos). No probado contra un archivo real exportado de
Siigo: los nombres de columna son por alias, si alguno no se reconoce se ajusta el alias.

## Importar compra desde el XML o ZIP de la DIAN (2026-12-18)

Equivalente a «Importa una Compra o Gasto desde XML o ZIP» de Siigo. El mismo `POST /purchases/extract` acepta,
además de foto/PDF (leídos con IA), el XML de la factura electrónica del proveedor (`AttachedDocument` o `Invoice`
suelta) o el ZIP que llega al correo (PDF + XML). Esos se leen **sin IA** con `application/dian-invoice-xml-reader.ts`
(función pura con specs): NIT y DV, razón social, correo/teléfono/dirección/municipio del proveedor, número, CUFE,
fecha de emisión y vencimiento, subtotal, impuestos, total y líneas (con IVA por línea y código de barras). Avisa si
trae impoconsumo (no descontable), descuentos/cargos globales que no cuadran o retenciones informadas, y rechaza con
mensaje claro notas crédito/débito y ApplicationResponse.

`ExtractPurchaseInvoiceUseCase` además: avisa si la factura está a nombre de otro NIT (compara con `Company.nit`),
avisa si esa factura de ese proveedor ya está registrada y no anulada (`IPurchaseDuplicateChecker`, implementado por
`PrismaPurchaseRepository.existsActive`), y usa el vencimiento del XML. En la web, si el proveedor no existe, el botón
«Crear proveedor con los datos de la factura» lo crea como obligado a facturar. Sigue siendo solo un borrador: la
compra se registra con `POST /purchases` tras revisar. Probado en vivo con un ZIP de prueba (lectura, creación del
proveedor, registro y aviso de duplicado al reimportar); no probado todavía con un XML real de un proveedor.

**Pendiente** (lo que Siigo llama «Causación automática DIAN»): traer las facturas recibidas directamente desde la DIAN
sin que el usuario baje el ZIP, y los eventos RADIAN (acuse de recibo, aceptación).

## Compras y pagos importados de Siigo (2026-12-19)

`POST /purchases/import-siigo {dryRun}` (`suppliers.manage`, `ImportSiigoPurchasesUseCase`). Lee los comprobantes
POSTED con `sourceType: "SiigoImport"` y número FC-/DS-/RP- (ya cargados por Contabilidad → Importar de Siigo) y crea:

- **Compra** por cada FC/DS (`importedFrom: "SIIGO"`, `externalNumber` único por empresa, `journalEntryId` = el
  comprobante importado): débitos = gasto/costo + IVA (2408/2495), créditos 22xx = cuenta por pagar, 2365-2368 =
  retenciones. No se recontabiliza; `CancelPurchaseUseCase` rechaza anular una compra importada.
- **Cuenta por pagar** con `payableAccountId` = la cuenta de Siigo (229999 "Causación automática compras"):
  `PostSupplierPaymentJournalEntryUseCase` debita esa cuenta en los abonos que se hagan después desde Contapro.
- **Pago a proveedor** por cada débito 22xx de un RP (`externalNumber`, `journalEntryId`), método efectivo si el
  crédito es 1105. Amarre: proveedor + número de factura ("I5K-7310890 Cuota: 1 Fecha: ..."); como el importador
  contable guardó en la compra la descripción de Siigo ("Cajas menores") y no el número, si no hay número se amarra
  por proveedor y valor (la compra más antigua con ese saldo exacto, si no la más antigua que lo cubra) y la compra
  toma el número de factura del pago.
- Documentos soporte a un empleado (ej. la contadora): se busca o crea el proveedor por documento.

Los RC de Siigo de TecniNacional son anticipos de clientes (2805), no abonos a facturas: no hay documento de anticipo
en Contapro, siguen en la contabilidad y en el estado de cuenta del cliente. La lista de compras ahora trae hasta 2000.

## Causación desde la DIAN (facturas recibidas) — 2026-12-21

`POST /purchases/dian-received/review` (`suppliers.manage`), `ReviewDianReceivedUseCase`. El navegador lee el Excel
de «Documentos recibidos» del portal de la DIAN y manda la hoja (filas x celdas); el servidor busca las columnas por
nombre (CUFE/CUDE, Folio, Prefijo, Fecha Emisión, NIT Emisor, Nombre Emisor, NIT Receptor, IVA, Total, Tipo de
documento, Grupo), omite lo emitido por la empresa, lo dirigido a otro NIT y los tipos que no son facturas o notas, y
cruza con compras y gastos: CUFE → proveedor + número (con o sin prefijo) → «Posible» por proveedor/beneficiario,
total (±1) y fecha (±45 días). Cada compra o gasto se usa una sola vez. Sin estado guardado: se vuelve a subir el
Excel cuando se quiera revisar. En la web, «Causar» arma el mismo resultado que el lector del XML (fuente
`DIAN_LIST`) y reusa su flujo: crear el proveedor si no existe y guardar el CUFE (si tiene la forma de la DIAN).
Subtotal = Total − IVA (INC y otros impuestos al costo). Las notas crédito/débito solo se listan.

Pendiente: probar con una exportación real de la DIAN (los nombres de columna se tomaron de la exportación conocida y
se buscan con tolerancia); buzón de correo de recepción como segunda etapa si se decide.

## Líneas por cuenta y forma de pago, como Siigo (2026-12-21)

Pedido de TecniNacional: el documento soporte de Siigo tiene renglones «Gasto / Cuenta contable»
(una cuenta del PUC por renglón, cada uno con su retención) y una «Forma de pago» que define la
cuenta del crédito. Las cuentas se eligen en cada documento, nunca quedan fijas en el proveedor
(decisión del usuario: si cambian después, los documentos viejos no se dañan).

- `POST /purchases` acepta `expenseLines` (`accountId` de clase 5/6/7 que reciba movimientos,
  `description`, `quantity`, `unitPrice`, `withholdingConceptId` opcional). Deben sumar el subtotal
  al centavo. El comprobante debita cada cuenta (renglones con la misma cuenta se suman). Las
  retenciones se agrupan por concepto (base = suma de los renglones que la llevan) y pasan por la
  misma regla de base mínima/no declarante. No se pueden mezclar con `withholdings` de la compra.
- El documento soporte sale con un renglón por línea y la retención de cada una
  (`ThirdPartyDocumentLineInput.withholdings`, Factus la manda por renglón).
- `payment.form`: `CREDIT` (cuenta por pagar elegida en `payableAccountId`, clase 2; sin ella 2205;
  se guarda en `AccountPayable.payableAccountId`, así el recibo de pago debita esa misma cuenta),
  `CASH` (caja elegida 1105xx, sin ella Caja general) o `BANK` (banco elegido, sin él el principal).
  De contado se registra el pago en el mismo paso con `RegisterSupplierPaymentUseCase`, con la fecha
  de la compra, y el documento soporte sale con forma de pago contado. Cancelar la compra reversa ese
  pago (ya lo hacía `CancelPurchaseUseCase`).
- Web: «Es un servicio o gasto» ahora muestra el editor de líneas (`ExpenseLinesEditor`) y la sección
  «Forma de pago» aparece en toda compra.
- Verificado en vivo (demo local, 2026-12-21): crédito a 233595 + abono que debita 233595; contado
  efectivo con fecha pasada (compra y pago con la misma fecha, caja 11050501); cancelación anula los
  dos comprobantes; registro desde la web con 2 líneas y retención en una sola. El envío real del
  documento soporte con retención por renglón a Factus **no** se probó (la demo no tiene numeración
  de documento soporte); el payload está cubierto por `factus-notes-support.spec.ts`.
- Empleados como proveedor: el buscador de proveedores de «Nueva compra» también lista los empleados
  cuya cédula todavía no es proveedor (marcados «(empleado)»). Al registrar la compra se crea el
  proveedor con sus datos (nombre completo, cédula, teléfono, correo, dirección; municipio de la
  empresa), no obligado a facturar y no declarante — se corrige después en Proveedores si aplica.
  Solo web, sin cambios de API. Verificado en la demo local.
- «Ver contabilización» (2026-12-21, como pidió el usuario a partir de Siigo): antes de crear la compra o
  el documento soporte, `POST /purchases/preview-entry` arma el comprobante sin guardar nada (mismas
  validaciones y mismo armado de renglones que la creación: `CreatePurchaseUseCase.preview` +
  `PostPurchaseJournalEntryUseCase.buildLines`) y, de contado, también el del pago. En pantalla se puede
  cambiar la cuenta de cualquier renglón (nunca los valores); al crear se mandan como `accountOverrides`
  (clave del renglón -> cuenta: `gasto:N`, `iva`, `pagar`, `ret:<tipo o subcuenta>`). Si se cambia la
  cuenta por pagar, también queda en la cuenta por pagar y el abono/pago de contado la debita. Si la
  compra cambia después de verla, la vista y las cuentas cambiadas se descartan. Proveedor que aún no
  existe (empleado o rápido): la vista usa sus datos tributarios. Verificado en la demo local.
