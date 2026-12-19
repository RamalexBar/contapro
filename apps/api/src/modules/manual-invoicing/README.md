# Modulo: Factura manual (sin POS/producto)

Estado: `POST /manual-invoices` crea una factura con lineas de descripcion libre (sin `Product`,
sin sesion de caja, sin catalogo de inventario) para una empresa que solo quiere facturar (ver
`docs/PRECIOS.md`/comparativo con Alegra "solo facturacion"). Reusa el mismo motor de facturacion
electronica que las ventas del POS (`modules/electronic-invoicing`, ver su README seccion 14 y el
tipo `ElectronicInvoiceSource`) — no es un pipeline paralelo: `ElectronicInvoice.manualInvoiceId`
es la sexta entidad fuente posible de ese modulo (junto a Sale/CreditNote/DebitNote/Purchase/
PayrollDetail), con el mismo XOR contra `saleId` a nivel de base de datos.

## Implementado

1. `POST /manual-invoices` (permiso `sale.create`): recibe `branchId`, `customerId` opcional, y
   `items[]` (`description`, `quantity`, `unitPrice`, `taxPercent` — sin `productId`). Antes de
   crear nada, exige que el perfil fiscal de la empresa (`modules/company`, `GET /company/profile`)
   este completo — decision de producto: una empresa que solo va a facturar debe cargar sus datos
   DIAN primero, mismo criterio que el onboarding de Alegra que motivo esta feature.
2. Calcula subtotal/IVA/total por linea (mismas funciones puras que `CreateSaleUseCase`:
   `calculateTax`/`round2` de `@erp/shared-utils`), crea el registro `ManualInvoice` +
   `ManualInvoiceItem[]`, audita `MANUAL_INVOICE_CREATED`, y llama a
   `GenerateElectronicInvoiceUseCase.execute({ source: { type: "manual", manualInvoiceId }, ... })`
   en un try/catch no bloqueante (mismo patron que `CreateSaleUseCase`) — si la generacion falla,
   la factura manual queda creada igual, sin CUFE, recuperable via
   `POST /electronic-invoicing/manual-invoices/:id/resubmit`.
3. `GET /manual-invoices` / `GET /manual-invoices/:id` (permiso `sale.read`).
4. Consulta de la factura electronica generada (metadata, XML, PDF/RIDE, reenvio manual) via los
   endpoints ya existentes de `electronic-invoicing`, mismo patron que las ventas:
   `GET/POST /electronic-invoicing/manual-invoices/:manualInvoiceId[/xml|/pdf|/resubmit]`.

## Limitaciones conocidas (deliberadamente fuera de alcance de esta iteracion)

- ~~Sin asiento contable ni cartera~~ (resuelto 2026-11-24): `PostManualInvoiceJournalEntryUseCase` contabiliza
  Debito 1305 Clientes (o 1105 Caja si no tiene cliente) / Credito 4135, 2408 IVA y 240810 impuesto al consumo, y con
  cliente se crea la `AccountReceivable` (`manualInvoiceId`, vencimiento `dueDate`, 30 dias por defecto) que se abona
  en Cobranza. Las facturas de la API publica (POS externo) pasan `postAccounting: false`: su venta ya la contabiliza
  el cierre de turno, y hacerlo aqui duplicaria el ingreso. Si contabilizar falla (ej. mes cerrado), la factura queda
  creada y se audita `MANUAL_INVOICE_ACCOUNTING_FAILED`.
- **Sin descuentos ni retenciones por linea**: a diferencia de `CreateSaleUseCase`, no hay
  `discountPercent` ni `SaleWithholding` — si se necesitan, agregarlos siguiendo el mismo patron
  que el POS.
- **Sin envio de RIDE por WhatsApp**: `SendInvoiceWhatsAppUseCase` sigue siendo exclusivo de
  ventas (`Sale.customerId`) — no se extendio a facturas manuales en esta iteracion.

## Cliente nuevo desde la misma pantalla (2026-11-26)

En la web, el selector de cliente tiene "+ Nuevo cliente": documento, nombre, correo y **municipio (obligatorio)**.
Al crear la factura se crea primero el cliente (`POST /customers`) y la factura sale a su nombre. El municipio es
obligatorio porque Factus/DIAN rechazan la factura a nombre de un cliente sin codigo de municipio ("El campo codigo
municipio es obligatorio", visto en el sandbox); si se elige un cliente existente sin municipio, la pantalla avisa y no
deja crear la factura. Con una sola sucursal, queda elegida sola.

## Anulación con nota crédito (2026-12-02)

`POST /manual-invoices/:id/void` (`{ reason }`, permiso `creditnote.create`) → `VoidManualInvoiceUseCase`.
Antes no había forma de corregir una factura de «Factura electrónica»: las notas crédito solo aceptaban
ventas del POS y el concepto 2 (anulación) no existía en la pantalla.

- Valida antes de emitir nada: documento electrónico **ACCEPTED**, que no esté ya anulada
  (`CreditNote.manualInvoiceId`, columna nueva, migración `20261202230000_credit_note_manual_invoice`) y que
  la cuenta por cobrar (si fue a crédito) no tenga abonos; la cancela.
- Nota crédito por el total, concepto DIAN **2**, con los mismos renglones de la factura.
  `GenerateElectronicCreditNoteUseCase` ahora acepta `manualInvoiceId` en lugar de `saleId` y referencia la
  factura con `findByManualInvoiceId`.
- Contabiliza con `PostNoteJournalEntryUseCase`: Débito 4175 (base) y 2408 (impuesto), Crédito Caja
  (consumidor final, la factura se registró de contado) o Clientes 1305 (con cliente). Solo si la factura
  tenía comprobante (`journalEntryId`; las de la API pública no contabilizan).
- UI: tarjeta «Facturas emitidas» en la página, con número DIAN, estado, PDF y «Anular».
- `GET /manual-invoices` trae además `electronic` (número/estado) y `voidNote`.

**Limitaciones:** solo anulación total (no notas parciales sobre estas facturas). Una factura con impuesto
al consumo (INC) reversa todo el impuesto contra 2408 (IVA), igual que las notas crédito libres. La
emisión real por Factus del concepto 2 sobre una factura manual se prueba en producción con TecniNacional
(FE563, 2026-12-02); el sandbox había verificado notas crédito de otros conceptos (2026-11-24).

**Prueba en producción (2026-12-03):** la nota de FE563 quedó en GENERATED (interna CPNC1): la cuenta de
Factus de TecniNacional no tenía rango de numeración para notas crédito. Se crea en el panel de Factus y se
reenvía con `POST /electronic-invoicing/credit-notes/:id/resubmit` (no duplica la nota).

## Forma de pago, observaciones y AIU (2026-12-03)

Pedido de TecniNacional (obras de construcción), a partir de sus facturas FE 559/560 hechas en Siigo.

- **Forma de pago** (`paymentForm` CASH | CREDIT, `paymentMethod` CASH | TRANSFER | CARD, columnas nuevas,
  migración `20261203120000_manual_invoice_payment_observation`). Antes toda factura con cliente era a crédito.
  Ahora se elige: de contado no hay cuenta por cobrar y se contabiliza contra Caja; a crédito exige cliente.
  A Factus va como `payment_details` (contado con su medio DIAN 47/10/48, o crédito con vencimiento).
  Sin `paymentForm` en el cuerpo (API pública) todo sigue como antes: contado genérico (42) hacia Factus.
  Facturas anteriores sin el dato: CREDIT si tienen cliente, CASH si no (`toRecord`).
- **Observaciones** (`observation`, hasta 250 caracteres): van a Factus (`observation`), al reenvío
  (`findSourceBillingInfo`) y al PDF junto con la forma de pago (`manualBilling` en `findByManualInvoiceId`).
  La pantalla precarga la observación de la última factura que la tuvo. El envío directo (XML propio) no la lleva.
- **AIU** (solo pantalla): «Agregar AIU» pone sin IVA las líneas de obra y agrega «Administración -
  Imprevistos x%» (sin IVA) y «Utilidad y%» (IVA 19 %) sobre el costo directo, redondeadas al peso. Da los
  mismos valores que la FE 559 de Siigo (verificado en el spec y en vivo local). Las líneas sin IVA van a la
  DIAN como excluidas, igual que el resto de líneas al 0 %.

**Limitación:** de contado por transferencia se contabiliza contra Caja (no se elige cuenta bancaria).

## Copiar de una cotización y copias por correo (2026-12-05)

Pedido de TecniNacional: no volver a escribir la cotización en la factura, y que la factura llegue también a
pagaduría, contador, etc.

- **Cotización de Contapro → factura.** `GET /quotes/:id` ahora trae `customerId` y el IVA de cada producto
  (`taxPercent`, de `Product.taxRate`). En Cotizaciones, el botón «Facturar» abre Factura electrónica con
  `?quoteId=`; también se puede elegir la cotización arriba en Factura electrónica («Copiar a la factura»). Las
  líneas quedan con el nombre del producto, la cantidad, el valor unitario con el descuento ya aplicado y el IVA.
  Solo copia: la cotización no cambia de estado y se puede facturar más de una vez.
- **Cotización en PDF o foto → factura.** `POST /manual-invoices/extract-quote` (mismo cuerpo que la lectura de
  facturas de compra: `fileBase64` + `mediaType`), `ExtractQuoteUseCase` + `ClaudeQuoteExtractionService`. Devuelve
  las líneas, el cliente (si existe en Contapro con el mismo documento, con o sin DV) y observaciones. Si el
  cliente no existe se abre «+ Nuevo cliente» con lo leído. Nunca emite: el usuario revisa y pulsa «Crear factura».
  **No probado con una cotización real**: la llave local de Anthropic no tiene saldo; se verificó que el endpoint
  responde el error amigable de IA no disponible.
- **Copias por correo.** `Customer.additionalEmails` (migración `20261205150000_customer_additional_emails`),
  `PATCH /customers/:id/emails` y el campo «Enviar copia a otros correos» en la factura (se precarga con los del
  cliente y, si se deja marcado, los recuerda). Tras emitir, la pantalla llama
  `POST /electronic-invoicing/manual-invoices/:id/email` (`SendInvoiceEmailUseCase`, Resend): PDF (RIDE) + XML
  firmado, `reply_to` = correo de la empresa, auditado (`ELECTRONIC_INVOICE_EMAILED` / `_EMAIL_FAILED`). Solo
  facturas aceptadas. Si el envío falla la factura ya quedó emitida: botón «Correo» en «Facturas emitidas» para
  reenviar a cualquier dirección. El correo principal del cliente lo sigue enviando Factus al emitir.
  Verificado en vivo local hasta la llamada a Resend (la llave local está vacía); no se envió un correo real.

## Sin resolución DIAN no se guarda; la pantalla dice si salió o no (2026-12-05)

- `CreateManualInvoiceUseCase` recibe (opcional) el repositorio de resoluciones de numeración: si la
  empresa no tiene una resolución `FACTURA_VENTA` activa y vigente para la sucursal (o para toda la
  empresa), rechaza con un mensaje claro **antes** de guardar. Antes se guardaba igual, se
  contabilizaba ingreso + cuenta por cobrar y la pantalla decía «Factura creada» aunque no había
  documento electrónico ni PDF (y no se podía reenviar, porque no existía registro de factura
  electrónica). Aplica también al endpoint público `POST /public/v1/electronic-invoices`.
- La respuesta de crear trae `electronic` (`fullNumber`, `status`) y `electronicError`. La web muestra
  verde solo si la DIAN la aceptó, amarillo si quedó en otro estado y rojo si no se emitió; las copias
  por correo solo se envían si quedó `ACCEPTED`. El botón PDF se oculta cuando no hay documento.

## Vista previa en PDF y motivo de rechazo con «Reenviar» (2026-12-06)

- Botón «Ver cómo queda (vista previa)» junto a «Crear factura»: `POST
  /electronic-invoicing/manual-invoices/preview-pdf` (permiso `sale.create`) recibe lo mismo que crear
  (más `newCustomer` si el cliente todavía no existe) y devuelve el PDF con el mismo layout del real,
  sin guardar nada: mismos cálculos que `CreateManualInvoiceUseCase`, sin número, CUFE ni QR, con la
  resolución vigente si existe y marca de agua «VISTA PREVIA - SIN VALIDEZ»
  (`mapManualPreviewToRideData` en `electronic-invoicing/application/ride-data-mapper.ts`).
- «Facturas emitidas» muestra el motivo de rechazo de la DIAN/Factus (`rejectionReason`) y un botón
  «Reenviar» (`POST /electronic-invoicing/manual-invoices/:id/resubmit`, ya existía) para reenviar
  después de corregir el dato, casi siempre del cliente (municipio, documento) en Clientes.
- El PDF ahora imprime la fecha de emisión en hora de Colombia (UTC-5): antes, lo emitido después de
  las 7 p. m. salía con la fecha del día siguiente.

## Descripciones de más de 250 caracteres (2026-12-06)

- Factus rechaza el nombre de un renglón con más de 250 caracteres («El campo nombre no debe contener
  más de 250 caracteres»; caso real: factura de obra con una descripción de ~390). Ahora:
  - Crear valida `description` ≤ 250 (zod, mensaje en español) y la web muestra el conteo desde 200
    caracteres y bloquea «Crear factura» diciendo qué línea acortar.
  - «Facturas emitidas» → en una rechazada, «Reenviar» abre «Corregir y reenviar»: el texto de cada
    línea editable con su conteo (cantidades, precios y totales no cambian). `POST
    /electronic-invoicing/manual-invoices/:id/resubmit` acepta `descriptionFixes: [{ from, to }]`
    (buscadas por el texto original, los ítems no guardan orden) — solo vía Factus. El XML local no
    se reescribe: se envía lo corregido y, al aceptarse, el XML firmado de Factus queda como el del
    documento y se actualizan los `ManualInvoiceItem`. Antes de llamar a Factus se valida el límite
    (`application/line-description-fixes.ts`) para no gastar un envío que va a ser rechazado.
- Sin probar en vivo contra Factus: solo specs + typecheck.

## Facturas históricas importadas de Siigo (2026-12-18)

`POST /manual-invoices/import-siigo` (permiso `accounting.manage`), UI en Factura electrónica → **Importar de Siigo**.
Convierte el historial de ventas de Siigo en facturas de verdad (con cliente, líneas, IVA, vendedor y vencimiento) y no
solo en comprobantes contables.

- **Origen**: Excel «Movimiento ventas y compras» de Siigo (Reportes → Movimiento facturas de venta). Lo lee la web
  (`apps/web/src/features/manual-invoicing/lib/siigo-invoices.ts`): una fila por línea ("Secuencia") y una fila
  "Formas de pago" con el total y el medio de pago. El total de cada línea ya trae el IVA.
- **CUFE** (opcional): de los XML de la DIAN que se descargan de Siigo (`cbc:UUID` CUFE-SHA384 + `cbc:ID` FE561), amarrados
  por consecutivo a la factura de Siigo (FE561 → FV-3-561, solo si es única). Con CUFE quedan `importedDianStatus
  ACCEPTED`. Sin CUFE pero dentro del rango de la lista, o cualquiera si el usuario marca que la lista está completa
  (`cufeListComplete`), quedan `NOT_SENT`: no cuentan como venta en el Inicio ni en los informes de ventas.
- **Sin recontabilizar**: `journalEntryId` apunta al comprobante del importador contable de Siigo (`sourceType
  "SiigoImport"`, `sourceId` = número Siigo). Si no existe, la factura queda sin amarrar y se avisa.
- **Sin DIAN**: no se crea `ElectronicInvoice`. Sin ella no se ofrecen PDF, correo, reenvío ni anulación.
- **Idempotente**: `@@unique([companyId, externalNumber])`. Reimportar reporta las facturas como "ya importadas".
- **Cliente**: se busca por documento sin dígito de verificación (`PrismaSiigoThirdPartyDirectory` de accounting) y se crea si
  no existe.
- Siigo escapa dos veces el texto (`&amp;quot;`): `cleanSiigoText` lo deja legible.
- La lista (`GET /manual-invoices`) ahora ordena por fecha de la factura y trae hasta 3.000: el historial importado se
  crea hoy pero es de otros años.
- Verificado en vivo contra el demo local con el Excel real de TecniNacional 2026 (4 facturas, totales exactos) y el XML
  de la FV-3-561. Todavía no se ha corrido en producción.

## Envío masivo por correo (2026-12-18)

Solo web (`BulkInvoiceEmailBar.tsx`): en Facturas emitidas se marcan varias facturas aceptadas por la DIAN, sin
anular y de un cliente con correo, y "Enviar por correo" las manda una por una con el mismo endpoint de envío
individual (correo principal + copias del cliente). Si una falla, las demás siguen y al final se listan las fallidas.
