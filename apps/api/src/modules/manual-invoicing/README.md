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
