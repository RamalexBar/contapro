# Modulo: Facturacion electronica DIAN

Estado: **generacion local de CUFE/CUDE/CUDS/CUNE (SHA-384) y XML por cada venta completada, cada
nota credito/debito que referencia una venta ya facturada, cada compra a un proveedor no obligado
a facturar electronicamente, y cada empleado de cada nomina aprobada, con numeracion DIAN real
(resolucion/rango/consecutivo por tipo de documento, salvo nomina — ver punto 12) consumida
atomicamente e independiente del consecutivo interno del POS. Si hay un certificado configurado
(`DIAN_CERTIFICATE_PATH`), tambien firma el XML con XAdES y lo encola para envio SOAP a la DIAN
(poller en proceso, uno por tipo de documento). Sin certificado configurado (el estado por
defecto), el comportamiento es identico al de antes: solo CUFE/CUDE/CUDS/CUNE + XML local, sin
firma ni envio. El envio real a la DIAN NO esta verificado contra su servicio real todavia (no hay
credenciales de habilitacion reales, ver "Limitaciones e items sin verificar"). **La nomina
electronica es, con diferencia, la parte MENOS verificada de todo el modulo** — esquema XML propio
(no UBL) sin contrastar contra el Anexo Tecnico, servicio SOAP distinto al de facturacion sin
confirmar ni en nombre, ver punto 12 y las limitaciones al final. El documento soporte (compras)
es la segunda parte menos verificada, ver mas abajo. **Facturas de venta** tienen ademas un
camino alternativo al envio directo de arriba, via proveedor tecnologico
(`Company.electronicInvoicingProvider = "FACTUS"`), **verificado** contra su sandbox real (punto
14) — el unico camino de envio de este modulo que no lleva el aviso "sin verificar" (se verifico
ademas de punta a punta a traves de una venta real completada en Contapro, no solo el cliente
aislado). MATIAS fue el primer proveedor tecnologico integrado y tambien llego a verificarse
contra su sandbox, pero se elimino del codebase el 2026-09-21 (decision del usuario: su soporte no
atendio el caso de uso de "casa de software" pese a que su propia web lo ofrece) — Factus quedo
como unico proveedor tecnologico.

## Modelos (`packages/database/prisma/schema/electronic-invoicing.prisma`)

- `InvoiceNumberingResolution` — rango de numeracion autorizado por la DIAN (prefijo, rango,
  consecutivo, vigencia), por empresa, opcionalmente por sucursal, y por `documentType`
  (`FACTURA_VENTA` | `NOTA_CREDITO` | `NOTA_DEBITO` | `DOCUMENTO_SOPORTE` — la DIAN emite
  resoluciones separadas por tipo de documento en la vida real). Independiente de `Sale.number`
  (ticket POS por sucursal, no debe tocarse).
- `ElectronicInvoice` — un registro por venta facturada electronicamente: numero DIAN asignado,
  CUFE, datos del comprador, el XML sin firmar (`xmlContent`) y firmado (`signedXmlContent`), y
  el estado del envio a la DIAN (`status`, `dianTrackingId`, `dianResponseXml`,
  `rejectionReason`, `submittedAt`, `respondedAt`). Enlazado 1:1 a `Sale`.
- `ElectronicCreditNote` / `ElectronicDebitNote` — analogos a `ElectronicInvoice` para notas
  credito/debito: mismo shape, pero con `cude` en vez de `cufe` y un `referenceCufe` (el CUFE de
  la factura original que la nota afecta, obtenido via `Sale.electronicInvoice` de la venta
  referenciada). Enlazados 1:1 a `CreditNote`/`DebitNote`.
- `ElectronicSupportDocument` — documento soporte por cada compra a un `Supplier` con
  `isObligatedToInvoice=false`: mismo shape que los anteriores, con `cuds` en vez de
  `cufe`/`cude` y **sin** campo de referencia (a diferencia de las notas, el documento soporte
  no afecta un documento previo — es el documento original de esa compra). Enlazado 1:1 a
  `Purchase`.
- `ElectronicPayroll` — nomina electronica, **estructuralmente distinta** a los otros 4 (ver punto
  12): `cune` en vez de `cufe`/`cude`/`cuds`, sin `numberingResolutionId` (usa
  `Company.payrollElectronicSequence`, un contador simple, no una resolucion DIAN — sin verificar
  que esto sea correcto), y enlazado 1:1 a `PayrollDetail` (el registro **por empleado**, no a
  `Payroll` que es el periodo completo) porque la DIAN exige un documento por empleado por
  periodo.

## Implementado

1. `POST /electronic-invoicing/numbering-resolutions` / `GET .../numbering-resolutions`:
   CRUD minimo de resoluciones DIAN (permiso `electronic-invoicing.manage` / `.read`).
   UI web (desde 2026-12-02): Integraciones -> Facturacion electronica (DIAN) -> tarjeta
   "Numeracion DIAN" (`NumberingResolutionsCard.tsx`), solo resolucion de factura de venta. Antes no
   habia pantalla y el error de Factus "crea una en Numeracion" no tenia a donde mandar al usuario.
   **Desde el panel de plataforma (2026-12-02):** Panel -> Empresas -> "Configurar facturacion"
   (`CompanyEinvoicingCard.tsx`, `interfaces/electronic-invoicing-admin.routes.ts`):
   `GET /admin/companies/:id/einvoicing`, `POST .../einvoicing/numbering-resolutions`,
   `PUT .../einvoicing/provider`. El operador registra la resolucion y carga las credenciales de
   Factus (que Factus le entrega al operador, no al cliente) sin conocer la clave del cliente. Corre
   los mismos casos de uso dentro de un TenantContext de esa empresa (validacion de plan pago,
   cifrado y auditoria iguales; el userId del AuditLog queda con el id del operador). Probado en
   vivo contra la API local: GET/POST ok, credenciales falsas -> 422 claro sin tocar la
   configuracion previa, token de empresa -> 401, empresa inexistente -> 404.
   **Siguiente numero (2026-12-02):** al registrar una resolucion se puede indicar `nextNumber`
   (opcional, dentro del rango) cuando la resolucion ya se uso con otro proveedor (ej. Siigo: ultima
   factura + 1). Se guarda como `currentNumber = nextNumber - 1`, y al activar Factus el rango se crea
   con `current = computeNextInvoiceNumber(resolucion)` en vez de `rangeFrom`, para no repetir
   numeros ya emitidos. Antes siempre arrancaba en `rangeFrom`.
2. Al completarse una venta —directamente en `CreateSaleUseCase`, o al autorizarse el ultimo
   descuento pendiente de una venta `PENDING_AUTHORIZATION` en `AuthorizeDiscountUseCase`—,
   justo despues de contabilizarla, se llama a `GenerateElectronicInvoiceUseCase`:
   - Reclama atomicamente el siguiente numero de la resolucion vigente para la sucursal (o la
     resolucion "toda la empresa" si no hay una especifica), en la misma transaccion que crea
     el `ElectronicInvoice` (`prisma-electronic-invoice.repository.ts`,
     `claimNumberAndGenerate`). El calculo del siguiente numero esta aislado en una funcion pura
     (`application/numbering-claim.ts`) con pruebas unitarias.
   - Genera el CUFE (`application/cufe-generator.ts`, SHA-384) y el XML
     (`application/ubl-invoice-xml-builder.ts`).
   - **Retenciones (RteFuente/ReteICA/ReteIVA, item 29 de `docs/ALCANCE.md`, ver
     `modules/accounting/README.md` para el detalle completo)**: si la venta tiene
     `SaleWithholding` aplicadas, el XML gana un bloque `<cac:WithholdingTaxTotal>` por tipo con
     monto > 0 (`buildWithholdingTaxTotal` en `ubl-invoice-xml-builder.ts`), usando los codigos
     de esquema DIAN 06 (ReteRenta) / 07 (ReteIVA) / 08 (ReteICA) — **sin verificar contra el
     Anexo Tecnico real**, mismo aviso que el resto de este README. El monto de ReteICA (si hay)
     se pasa al generador de CUFE en el slot `icaAmount` que ya existia (antes siempre 0) —
     RteFuente/ReteIVA quedan confirmados **fuera** de la formula del CUFE (solo IVA/INC/ICA
     segun el Anexo Tecnico). El documento soporte de compras (punto 8 mas abajo) **no** lleva
     retenciones todavia.
   - Actualiza `Sale.cufe` e `Sale.invoiceXmlUrl` (con la ruta de este modulo,
     `/api/electronic-invoicing/sales/{saleId}/xml`).
   - **Si `DIAN_CERTIFICATE_PATH` esta configurado**, ademas firma el XML (ver punto 4) y lo
     deja `PENDING_SUBMISSION` para que el poller lo envie.
3. Ventas sin cliente (`Sale.customerId == null`, venta a "consumidor final") igual se
   facturan, usando la constante `DIAN_GENERIC_FINAL_CONSUMER`
   (`application/constants.ts`) — **valor sin verificar**, ver mas abajo.
4. **Firma XAdES-BES** (`infrastructure/xades-xml-signer.ts`, sobre `xadesjs`/WebCrypto nativo de
   Node — no hizo falta `@peculiar/webcrypto`) y **carga de certificado PKCS#12**
   (`infrastructure/node-forge-certificate-loader.ts`, con `node-forge`). Probado con un
   certificado autofirmado generado en memoria (`infrastructure/__fixtures__/self-signed-cert.ts`):
   la firma verifica correctamente y el XML resultante es bien formado. **No** verificado contra
   XAdES-EPES/politica de firma de la DIAN ni contra su XSD oficial — ver limitaciones.
5. **Envio asincrono a la DIAN** (`infrastructure/dian-soap-client.ts`, sobres SOAP armados a
   mano + `fetch`, sin el paquete `soap`) y su maquina de estados
   (`application/use-cases/poll-dian-submissions.use-case.ts`, con pruebas usando un
   `IDianClient` falso): un poller en proceso (`infrastructure/dian-submission-poller.ts`,
   arrancado desde `server.ts` solo si hay certificado configurado) envia las facturas firmadas
   pendientes y consulta el estado de las ya enviadas, transicionando a `ACCEPTED`/`REJECTED`.
   **Esta parte NO esta probada contra la DIAN real** — ver limitaciones.
6. `POST /electronic-invoicing/sales/:saleId/resubmit`: reenvio manual para una factura
   `REJECTED` o que quedo sin firmar por un error transitorio (permiso `electronic-invoicing.manage`).
7. Si la generacion o la firma fallan, la venta **no** se bloquea: queda `COMPLETED` sin CUFE (o
   sin firmar) y se audita (`ELECTRONIC_INVOICE_GENERATION_FAILED` /
   `ELECTRONIC_INVOICE_SIGNING_FAILED`) — mismo criterio que la contabilizacion automatica de
   ventas, que tampoco bloquea la venta.
8. `GET /electronic-invoicing/sales/:saleId` (metadata) y `.../sales/:saleId/xml` (el XML firmado
   si existe, si no el sin firmar, `application/xml`).
9. Auditoria: `INVOICE_NUMBERING_RESOLUTION_CREATED`, `ELECTRONIC_INVOICE_GENERATED`,
   `ELECTRONIC_INVOICE_GENERATION_FAILED`, `ELECTRONIC_INVOICE_SIGNING_FAILED`,
   `ELECTRONIC_DOCUMENT_SUBMITTED`, `ELECTRONIC_DOCUMENT_ACCEPTED`, `ELECTRONIC_DOCUMENT_REJECTED`
   (estas 3 ultimas compartidas por factura/nota credito/nota debito — `entityType` en el
   registro distingue cual es cual).
10. **Notas credito/debito electronicas (CUDE)**: al emitir una nota credito/debito que
    referencia una venta (`saleId`) con factura electronica ya generada, `CreateCreditNoteUseCase`
    / `CreateDebitNoteUseCase` llaman a `GenerateElectronicCreditNoteUseCase` /
    `GenerateElectronicDebitNoteUseCase` (mismo patron try/catch no bloqueante que usan las
    ventas). Genera el CUDE (`application/cude-generator.ts`, con pruebas) referenciando el CUFE
    de la factura original, y el XML UBL (`application/ubl-note-xml-builder.ts`, compartido entre
    credito/debito ya que solo cambian el elemento raiz y el codigo de tipo). Si la nota **no**
    tiene `saleId`, o la venta referenciada aun no tiene factura electronica (sin certificado, o
    fallo su generacion), no se genera CUDE — la nota se emite igual, sin bloquear, y se audita
    `ELECTRONIC_CREDIT_NOTE_GENERATION_FAILED` / `ELECTRONIC_DEBIT_NOTE_GENERATION_FAILED`.
    Firma/envio/reenvio manual reusan exactamente la misma infraestructura que facturas
    (`IXmlSigner`, `IDianClient`, `PollDianSubmissionsUseCase`, el poller) via el puerto generico
    `IElectronicDocumentSubmissionRepository` — no hay una segunda maquina de estados duplicada.
    Endpoints: `GET/POST /electronic-invoicing/credit-notes/:creditNoteId[...]` y
    `.../debit-notes/:debitNoteId[...]`, mismos permisos que facturas.
11. **Documento soporte electronico (compras, CUDS)**: `Supplier` gano el campo
    `isObligatedToInvoice` (default `true`). Al registrar una compra (`CreatePurchaseUseCase`)
    contra un proveedor marcado `false`, se llama a `GenerateElectronicSupportDocumentUseCase`
    (mismo patron try/catch no bloqueante). Genera el CUDS
    (`application/cuds-generator.ts`, con pruebas — sin campo de referencia) y el XML
    (`application/ubl-support-document-xml-builder.ts`, con los roles de comprador/vendedor
    **invertidos** respecto a facturas: `AccountingSupplierParty` = el proveedor,
    `AccountingCustomerParty` = la propia empresa, porque quien emite el documento es la empresa
    actuando en nombre del proveedor que no puede facturar). Compras contra proveedores sin
    marcar (el caso comun, default `true`) no generan nada. Reusa la misma infraestructura de
    firma/envio/reenvio que facturas y notas. Endpoints:
    `GET/POST /electronic-invoicing/purchases/:purchaseId[...]`. **Esta es la segunda parte menos
    verificada de todo el modulo (despues de nomina) — ver limitaciones.**
12. **Nomina electronica (CUNE)** — la Resolucion 000013 de 2021 define un tipo de documento DIAN
    estructuralmente distinto a los 4 anteriores (todos UBL, mismo servicio DIAN): esquema XML
    **propio, no UBL**, codigo unico **CUNE** (no CUFE/CUDE/CUDS), y un **servicio web DIAN
    separado**. `Employee` gano `middleName`/`secondLastName`/`workerType`/`workerSubtype`
    (campos que la DIAN exige y que no existian). Al aprobar una nomina (`ApprovePayrollUseCase`,
    despues de contabilizarla — ese paso sigue bloqueante, sin cambios), se itera cada
    `PayrollDetail` (un empleado) y se llama a `GenerateElectronicPayrollUseCase` por cada uno, en
    su propio try/catch — un empleado fallando no frena a los demas ni bloquea la aprobacion
    (`ELECTRONIC_PAYROLL_GENERATION_FAILED` si falla). Genera el CUNE
    (`application/cune-generator.ts`, con pruebas — la formula de concatenacion es, de los 4
    generadores, la que menos documentacion publica tiene para contrastar) y el XML
    (`application/dian-payroll-xml-builder.ts`, **no UBL**, estructura best-effort con bloques
    `Empleador`/`Trabajador`/`Periodo`/`Devengados`/`Deducciones`/`ComprobanteTotal` — tratar como
    placeholder mas aun que el de documento soporte). La retencion en la fuente se envia fija en
    `0.00`: el motor de calculo de nomina actual no la calcula, no se inventa un valor. El envio
    usa `DianNominaSoapClient` (`infrastructure/dian-nomina-soap-client.ts`), una clase separada
    de `DianSoapClient` con su propio endpoint (`DIAN_NOMINA_SOAP_ENDPOINT`) porque es un servicio
    DIAN distinto — ni siquiera los nombres de operacion (`SendNominaAsync`/`GetStatusNomina`)
    estan confirmados publicamente, a diferencia del de facturacion. Todo lo demas (firma XAdES,
    maquina de estados, poller, reenvio manual) reusa el motor generico existente sin cambios.
    Endpoints: `GET/POST /electronic-invoicing/payroll-details/:payrollDetailId[...]`. **No
    confundir con el desprendible de pago** (`GET /payslips/:id/pdf`, `modules/payroll`,
    iteracion 14): ese es el comprobante interno que recibe el empleado y funciona para cualquier
    periodo calculado, sin depender de que la nomina se haya facturado electronicamente ante la
    DIAN; el RIDE de aqui (punto 13) es el comprobante fiscal, solo existe si el CUNE se genero.
13. **RIDE (representacion grafica en PDF)** — los 5 tipos de documento ahora tienen un endpoint
    `GET .../{sales/:saleId, credit-notes/:creditNoteId, debit-notes/:debitNoteId,
    purchases/:purchaseId, payroll-details/:payrollDetailId}/pdf` que devuelve un PDF (`pdfkit`,
    Node puro, sin navegador headless — mismo criterio que el resto del modulo de no depender de
    runtimes pesados). Un solo layout compartido
    (`infrastructure/pdfkit-ride-renderer.ts`) sirve a los 5 tipos; cada uno tiene su propia
    funcion adaptadora en `application/ride-data-mapper.ts`
    (`mapInvoiceToRideData`/`mapNoteToRideData`/`mapSupportDocumentToRideData`/
    `mapPayrollToRideData`). El emisor, la contraparte (comprador/proveedor/trabajador), los
    totales y las lineas **se parsean del `xmlContent` ya guardado** en vez de volver a consultar
    `Sale`/`Purchase`/`Product` — los tipos de dominio `Electronic*Record` son deliberadamente
    minimos (numero, codigo unico, estado) y no duplican esos datos, así que el XML es la unica
    fuente disponible sin acoplar este modulo a otros (`application/xml-document-extractor.ts`,
    con pruebas). Sin logo de empresa en esta version (evita I/O de red durante el render). Con
    `DIAN_ENVIRONMENT=HABILITACION` (el default) el PDF lleva una marca de agua diagonal
    "HABILITACION - NO VALIDO COMO DOCUMENTO FISCAL". **Ver limitaciones**: el formato del QR y el
    layout en si no estan validados contra el Anexo Tecnico DIAN vigente, y el documento soporte
    no tiene desglose de lineas (hereda el hueco de su XML, ver punto 8).
    **Encabezado con datos de la empresa + resolucion DIAN (2026-09-22)**: a diferencia del resto
    del RIDE (que parsea solo el XML), el encabezado del A4 (`renderRidePdf`, no la tirilla
    termica) ahora completa `issuer` con datos que **no viajan en el XML firmado** —
    `Company.address/municipality/department/taxRegime/fiscalResponsibilities/phone/email`,
    consultados EN VIVO al momento de imprimir vía `ICompanyReader` (ya no solo nit+legalName del
    XML) — y agrega un bloque "Resolucion DIAN No. X: autoriza del PREFIJO-desde al PREFIJO-hasta,
    vigente del ... al ..." resuelto con `findResolutionForFullNumber` (`ride-data-mapper.ts`),
    que empareja el `fullNumber` ya emitido con la `InvoiceNumberingResolution` que lo autorizo por
    prefijo + rango (necesario porque una empresa puede tener resoluciones vencidas ademas de la
    vigente). Nomina no tiene resolucion (numeracion propia, ver punto 12) asi que ese campo queda
    `null` ahi. `SendInvoiceWhatsAppUseCase` usa el mismo camino. Sigue sin logo (deliberadamente
    fuera de alcance: no existe infraestructura de subida de archivos en Contapro todavia —
    `Company.logoUrl` es un campo sin usar, pendiente de decidir Supabase Storage vs. BD).
14. **Proveedor tecnologico (Factus API)** — alternativa al envio directo a la DIAN (puntos 4-5
    de arriba), solo para **facturas de venta** por ahora. `Company.electronicInvoicingProvider`
    (`DIRECT` default | `FACTUS`) decide el camino en `GenerateElectronicInvoiceUseCase` /
    `ResubmitElectronicInvoiceUseCase`. A diferencia del envio directo, Factus recibe datos
    estructurados en JSON (no XML ya firmado) y el mismo genera CUFE/XML/firma y transmite a la
    DIAN, todo en una llamada sincrona (sin poller) — puerto
    `domain/third-party-invoicing-client.ts`, implementacion real en
    `infrastructure/factus-invoicing-client.ts`. **Verificado en vivo contra su sandbox**
    (`https://api-sandbox.factus.com.co`, 2026-09-18): autenticacion OAuth2 + una factura de
    prueba real creada con `is_validated: true`, CUFE real, y **ademas verificado de punta a
    punta a traves del flujo real de Contapro** (venta completada -> `POST /sales` ->
    `GenerateElectronicInvoiceUseCase` -> Factus -> `ElectronicInvoice.status = "ACCEPTED"` con
    CUFE y XML firmado reales).

    Notas de arquitectura (ver cabecera de `infrastructure/factus-invoicing-client.ts`):
    - **Autenticacion OAuth2 "password grant"** (`client_id` + `client_secret` + `email` +
      `password` -> `access_token` de 1h), no un token fijo por empresa. El cliente se
      re-autentica en cada llamada en vez de cachear/refrescar el token — mas simple, sin bugs
      de token vencido, a costa de una llamada HTTP extra por factura.
    - Factus **no acepta el prefijo/resolucion/consecutivo de Contapro** — exige un
      `numbering_range_id` (id interno que Factus asigna al crear el rango de numeracion EN SU
      plataforma) y es **Factus quien decide el numero final del documento** (`data.number`, ej.
      `"SETP990019699"`). El `fullNumber` que Contapro ya reservo localmente viaja solo como
      `reference_code` de correlacion, no como el numero real —mismo tipo de aviso que ya existe
      para el CUFE local provisional vs el real del proveedor.
    - El XML firmado **no viene en la respuesta de creacion** — se pide aparte con
      `GET /v2/bills/{number}/download-xml`. Si esa segunda llamada falla, la factura queda
      `ACCEPTED` igual (ya se emitio en Factus, irreversible) pero con `signedXmlContent` vacio —
      limite conocido, no auto-reintentado (Factus rechazaria un reintento de creacion por
      `reference_code` duplicado).
    - Las 5 credenciales (4 de OAuth2 + `numberingRangeId`) viajan empaquetadas en un solo JSON
      dentro de `Company.factusCredentialsEncrypted` (cifrado, `shared/crypto/credential-cipher.ts`,
      AES-256-GCM, clave maestra `CREDENTIALS_ENCRYPTION_KEY`) — un solo campo en vez de 5
      columnas, y evita ampliar la firma de `IThirdPartyInvoicingClient.submitInvoice` (sigue
      recibiendo un solo `apiToken: string`) solo para este proveedor. Nunca un token/credencial
      global en `env`, porque cada empresa cliente de Contapro necesita su propia cuenta Factus
      bajo su propio NIT.
    - Datos por venta (2026-10-17, probados de punta a punta contra el sandbox con ventas reales de
      Contapro): `payment_details` sale de los pagos de la venta (efectivo `10`, tarjeta `48`,
      transferencia `47`, credito con forma `2`, medio `1` y el vencimiento de la cuenta por
      cobrar). Factus exige que sumen el total **antes** de retenciones: el vuelto se quita del
      efectivo y lo retenido se suma al ultimo pago (`buildPaymentDetails`). Descuento por linea en
      `discount_rate`; linea sin impuesto (2026-11-04): Factus exige `taxes` en cada linea y rechaza una lista
      vacia, asi que exento va como IVA `0.00` y lo demas (excluido, IVA 0 % sin tipo, emisor no responsable de
      IVA) como `[{ is_excluded: true }]`, segun el ejemplo «impuesto excluido» de la documentacion de Factus;
      antes cualquier venta con un producto al 0 % era rechazada. Retenciones de la venta en `withholding_taxes` de cada linea (ReteIVA solo en
      lineas con IVA; si la base de una retencion no es el subtotal completo, el valor que calcula
      Factus puede diferir del de Contapro). Comprador con NIT: `dv` (escrito o calculado),
      `company`, persona juridica, y tributo/responsabilidades de `Customer.dianTaxRegimeId`
      (`"01"` IVA / `"ZZ"`) y `Customer.dianTaxLevelId` (`"O-13,O-23"`), por defecto `"ZZ"` y
      `["R-99-PN"]`. Fijos: `document: "01"`, `operation_type: "10"`. Facturas sin pagos (manuales,
      API publica) siguen saliendo de contado, medio `42`.
    - El PDF de una factura de Factus toma del XML firmado el numero legal, el ambiente
      (`ProfileExecutionID`), el QR de la DIAN y la resolucion (`sts:InvoiceControl`). El reenvio
      (`ResubmitElectronicInvoiceUseCase`) vuelve a leer cliente, pagos, vencimiento y retenciones
      de la venta (`findSourceBillingInfo`), y usa el precio neto de cada linea del XML local.
    - ~~La API de ventas fallaba ("El comprobante no cuadra") si el pago en efectivo superaba el total~~:
      corregido el 2026-11-24 (`pos/sale/application/settle-payments.ts`): el vuelto se descuenta del efectivo
      antes de guardar la venta; un sobrante que no es efectivo se rechaza antes de guardar nada.
    - Notas credito/debito y documento soporte usan Factus desde el 2026-11-24 (punto 16), y la
      nomina electronica tambien (punto 17, sin verificar). Eventos RADIAN todavia no.

    **Activacion 100% automatica** (`SetElectronicInvoicingProviderUseCase`,
    `domain/factus-account-provisioner.ts`, `infrastructure/factus-account-provisioning.service.ts`,
    agregado 2026-09-21): el usuario carga solo las 4 credenciales OAuth2 (nunca el
    `numbering_range_id` a mano) — el caso de uso toma la `InvoiceNumberingResolution` de factura
    de venta activa que Contapro ya tiene registrada y llama `POST /v2/numbering-ranges` de Factus
    para crear ese mismo rango alla, quedandose con el `numbering_range_id` que Factus devuelve;
    tambien sube el logo de la empresa (`Company.logoUrl`) a Factus via `POST /v2/companies/logo`
    si ya hay uno cargado (best-effort, no bloquea la activacion si falla). **Sin verificar contra
    un servicio real**: ambos endpoints devuelven `500 Internal Server Error` en el sandbox
    compartido de Factus (`sandboxv2@factus.com.co`) sin importar el contenido del request —
    probado 2026-09-21 con el payload documentado exacto (confirmado contra
    developers.factus.com.co/rangos-de-numeracion/facturación/crear-rango/, el link de esa pagina
    en la coleccion de Postman de Factus esta roto) y con una imagen minima valida para el logo.
    Apunta a que esas dos operaciones estan bloqueadas para cuentas de sandbox compartidas, no a
    un error de formato del lado de Contapro — falta una cuenta de Factus dedicada (no compartida)
    para confirmarlo en vivo.

    **MATIAS** fue el primer proveedor tecnologico integrado (2026-09-18) y llego a verificarse
    contra su propio sandbox (factura de prueba real autorizada), pero se elimino del codebase por
    completo el 2026-09-21 (decision del usuario: su soporte respondio que "no es para
    desarrolladores", lo cual no coincide con su propia web) — no quedo ningun archivo, campo de
    base de datos (`matiasApiTokenEncrypted` se borro de `Company` via migracion) ni opcion de UI
    relacionada con MATIAS. `Customer` conserva 6 columnas opcionales que se habian agregado para
    su catalogo interno (`dianIdentityDocumentId`/`dianTypeOrganizationId`/`dianTaxRegimeId`/
    `dianTaxLevelId`/`dianCountryId`/`dianPostalCode`) — quedaron sin ningun consumidor (solo
    `dianCityId` lo usa Factus hoy, para `municipality_code`), no se borraron del schema para no
    ampliar el alcance de este cambio, ver `customers.prisma`.
15. **Tope de documentos DIAN por plan** (decision de negocio 2026-09-21, ver memoria
    `factus-pricing-and-caps` — comprada la Bolsa Anual Multifacturador de Factus de 10.000
    documentos/año, $630.000 COP, $63/documento): `Plan.maxElectronicDocumentsPerMonth` (`150`
    Emprendedor / `350` Pyme / `650` Plus / `null` TRIAL = sin tope) protege el margen de Contapro
    contra un cliente de alto volumen. `GetElectronicDocumentUsageUseCase`
    (`GET /electronic-invoicing/document-usage`) expone el consumo del mes en curso vs. el tope
    del plan activo — **es de solo lectura, no bloquea nada todavia**: el excedente sobre el tope
    se decidio cobrar aparte, pero el mecanismo de cobro no esta definido, asi que por ahora esto
    es solo para seguimiento manual (UI en `IntegrationsPage.tsx`, barra de progreso arriba de la
    seccion de proveedor DIAN). El conteo es una aproximacion: suma documentos en estado
    `ACCEPTED`/`REJECTED` de los 5 tipos que comparten la misma bolsa (factura, notas
    credito/debito, documento soporte, nomina) del mes calendario en curso, sin distinguir si ese
    documento en particular salio por FACTUS o por DIRECT (no importa en la practica, una empresa
    solo tiene un proveedor activo a la vez) — ver
    `domain/electronic-document-usage.repository.ts`.

    **Regla dura que si se aplica**: una empresa en el plan `TRIAL` no puede activar FACTUS
    (`SetElectronicInvoicingProviderUseCase.assertNotOnTrialPlan`, tambien falla si la empresa no
    tiene ninguna suscripcion activa) — el trial es gratis y no deberia poder gastar la bolsa de
    documentos que Contapro ya pago. TRIAL sigue pudiendo facturar por DIRECT sin restriccion.

16. **Notas credito/debito y documento soporte por Factus** (2026-11-24). Antes solo la factura
    salia por Factus: una empresa con FACTUS que hacia una devolucion, una nota o una compra a un no
    obligado a facturar generaba el documento por el camino directo (sin verificar, sin
    credenciales), es decir, sin validez ante la DIAN.

    - **Endpoints de Factus** (verificados en su sandbox el 2026-11-24, CRTE1933/ND618/SEDS984001650 con
      curl y CRTE1934/CRTE1935/ND619/SEDS984001651 a traves del flujo real de Contapro):
      `POST /v2/credit-notes/validate`, `POST /v2/debit-notes/validate`,
      `POST /v2/support-documents/validate` y su `GET /v2/{tipo}/{numero}/download-xml`.
      `FactusInvoicingClient.submitNote/submitSupportDocument`, payloads en `buildNotePayload` y
      `buildSupportDocumentPayload`.
    - **Referencia a la factura**: por `bill_number`, el numero legal que Factus le dio
      (`ElectronicInvoiceWithXml.providerNumber`, leido de `dianResponseXml`). La factura tiene que
      estar ACCEPTED por Factus; si no, la nota falla con un mensaje claro (y queda auditada).
    - **Rango de numeracion**: se consulta en cada envio (`GET /v2/numbering-ranges?filter[document]=22|23|24`)
      y se usa el primero activo y no vencido. Las notas no tienen resolucion DIAN (el rango se crea
      solo con prefijo en el panel de Factus); el documento soporte si. Sin rango activo, el error
      dice que hay que crearlo en Factus.
    - **Numeracion en Contapro**: Factus decide el numero legal. Para guardar el documento antes
      del envio, Contapro usa una numeracion interna (`CPNC`/`CPND`/`CPDS`,
      `resolutionNumber = "INTERNA-PROVEEDOR"`, creada sola la primera vez, ver
      `findResolutionForClaim` en `numbering-claim.ts`) que el camino directo nunca usa. Al
      aceptarse, prefijo/numero/fullNumber pasan a ser los de Factus (`applyThirdPartyResult`).
    - **Reenvio sin duplicar**: la solicitud enviada se guarda (`providerRequest`) antes de enviarla;
      el reenvio manda la misma, con el mismo `reference_code`, y Factus devuelve el documento que
      ya habia creado (probado: una nota marcada REJECTED a mano se reenvio y volvio CRTE1934, no una
      nueva).
    - **Reglas que impuso el sandbox** (la documentacion dice otra cosa): la nota debito exige
      `customer`; el proveedor de un documento soporte residente en Colombia va siempre con tipo 31
      (NIT; el de una persona natural es su cedula) y un digito de verificacion valido; los impuestos
      del documento soporte solo admiten el codigo 01. Las notificaciones de la DIAN en `data.errors`
      (ej. "correo no informado") llegan aun con el documento validado y no son un rechazo.
    - **Renglones**: devolucion = los productos devueltos con su precio, descuento y tarifa (mismo
      codigo `ITEM-n` que la factura); nota libre = el valor repartido entre las tarifas de IVA de la
      venta (`noteLinesFromAmount`); nota debito por intereses o gastos de cobranza = un renglon
      excluido de IVA (solo "3 Cambio del valor" lleva IVA); documento soporte = los productos que
      entraron al inventario o un renglon por el subtotal, con la tarifa estandar mas cercana al IVA
      de la compra y la retencion por renglon solo si se practico sobre todo el subtotal.
    - **Conceptos de correccion** en `constants.ts` (`CREDIT_NOTE_CONCEPTS`/`DEBIT_NOTE_CONCEPTS`).
      `CreditNote.conceptCode`/`DebitNote.conceptCode` los guardan.
    - **Contabilidad de las notas libres** (2026-11-24, `PostNoteJournalEntryUseCase`): nota credito = Debito 4175
      (rebajas y descuentos en ventas) por la base y 2408 por el IVA, Credito Caja, Bancos o Clientes segun "como se
      devuelve" (`settlement`); nota debito = Debito Clientes (o Caja sin cliente), Credito 421005 intereses, 4250
      gastos de cobranza, 4135 cambio del valor (con IVA) o 4295 otros. Las notas de devoluciones las sigue
      contabilizando la devolucion. La nota debito con cliente no crea cuenta por cobrar en Cobranza (solo el asiento a 1305).
    - Pendiente: notas de ajuste al documento soporte (`POST /v2/adjustment-notes/validate`, no hay
      flujo para corregir una compra todavia) y nomina electronica por Factus.

17. **Nomina electronica por Factus** (2026-11-24) — **NO VERIFICADA**: el sandbox compartido de
    Factus responde `403 "La empresa no tiene habilitada la creacion de este documento"` a cualquier
    `POST /v2/payrolls`, incluso vacio, antes de validar los campos. Hay que pedirle a Factus que
    habilite nomina en la cuenta (sandbox o la de produccion) para probarla de punta a punta.

    - **Un documento por empleado por mes** (Res. DIAN 000013 de 2021): `IssueElectronicPayrollUseCase`
      (modulo payroll) emite cuando el mes queda completo (aprobada la nomina que llega al ultimo dia y
      ninguna del mes sin aprobar), sumando las quincenas (`buildMonthlyElectronicPayrolls`). Aprobar la
      primera quincena no emite nada. Antes se generaba un documento por cada nomina aprobada.
    - Boton **Emitir nomina electronica** (`POST /payrolls/:id/electronic-payroll`, nominas aprobadas):
      emite lo que falte y reenvia lo rechazado; lo autorizado no se toca. Sirve para reintentar despues
      de corregir un dato (ej. el codigo DANE de la empresa, obligatorio como lugar de trabajo).
    - Payload (`buildPayrollPayload`, segun developers.factus.com.co/nomina/crear-y-validar): periodo
      quincenal `4` o mensual `5` con una fecha de pago por nomina; trabajador con codigos DIAN; `suel`,
      `tra`, `hora` (1 HED, 2 HEN, 3 RN, 5 recargo dominical, con su porcentaje), `vaca`, `inca` (1 comun,
      3 laboral), `lice` (1 maternidad/paternidad, 3 no remunerada); deducciones `salu`, `pens`, `dedu`
      (FSP), `rete`, `libr`, `otra`. Factus calcula los totales; el neto se compara con el de Contapro.
    - Rango: `GET /v2/numbering-ranges/payrolls?filter[is_enabled]=true` (ids de texto), el primero activo
      de tipo "Nomina" (no "Nota de Ajuste Nomina"). Este endpoint si respondio en el sandbox.
    - Reenvio con la misma solicitud guardada (`ElectronicPayroll.providerRequest`), como las notas.
    - Corregido de paso: `DIAN_CONTRACT_TYPE_CODE` tenia fijo e indefinido invertidos (fijo = 1, indefinido = 2).
    - **Prestaciones pagadas (2026-12-03)**: la nomina del mes suma las liquidaciones de Liquidar prestaciones
      registradas ese mes (`addBenefitSettlements` en modules/payroll): `prim` (con dias), `cesa` 1 cesantias y
      2 intereses con su %, vacaciones compensadas como `vaca` tipo 2. Las provisiones mensuales no se reportan.
      La indemnizacion por retiro todavia no se reporta.
    - **Verificado en el sandbox de nomina de TecniNacional (2026-12-03)**: 20 documentos aceptados (NEF1-NEF20,
      abril-agosto 2026, 4 empleados): minimo/medio/alto/integral, horas extra diurnas/nocturnas, recargo
      nocturno y dominical, vacaciones, licencia de paternidad y no remunerada, incapacidad comun y laboral,
      prima y cesantias con intereses. Factus respondio a veces 500 o "Se encontro una nomina pendiente por
      enviar a la DIAN"; el boton Emitir nomina electronica los reenvio y quedaron aceptados.
    - **Nota de ajuste de eliminacion (2026-12-03)**: `POST /electronic-invoicing/payroll-details/:id/delete`
      con `{ reason }` (permiso `payroll.approve`), `DeleteElectronicPayrollUseCase`. Factus solo documenta la
      de eliminacion (`POST /v2/adjustment-payrolls` con `payroll_number` y `reference_code`; el rango "Nota de
      Ajuste Nomina" es opcional y se manda si existe). La nota (numero, CUNE, XML, motivo) queda en las columnas
      `adjustment*` de `ElectronicPayroll`. En la web: Nomina → expandir el periodo → "Eliminar ante la DIAN"
      junto al numero de la nomina electronica del empleado.
    - Una nomina eliminada no se vuelve a emitir sola (el boton Emitir la cuenta como `deleted`). Limitacion:
      todavia no hay como emitir una nomina nueva para ese empleado y mes (el documento esta ligado 1:1 al
      detalle de nomina), ni nota de reemplazo (Factus no la documenta).
    - **Verificado en el sandbox de TecniNacional (2026-12-03)**: 4 notas aceptadas, NAN1-NAN4, que eliminan
      NEF1-NEF4 (agosto 2026). Factus pidio estas 4 para habilitar la nomina electronica en produccion.

## Como probar localmente sin credenciales DIAN

No hace falta un certificado real para ejercitar todo el camino de firma:

```
openssl req -x509 -newkey rsa:2048 -keyout test-key.pem -out test-cert.pem -days 365 -nodes -subj "/CN=Test DIAN Emisor/O=Test/C=CO"
openssl pkcs12 -export -out test-cert.p12 -inkey test-key.pem -in test-cert.pem -passout pass:test1234
```

Configurar en `.env`:
```
DIAN_CERTIFICATE_PATH="C:/ruta/a/test-cert.p12"
DIAN_CERTIFICATE_PASSWORD="test1234"
```

Con esto, cada venta completada queda `PENDING_SUBMISSION` con `signedXmlContent` poblado — la
firma es criptograficamente real y verificable, solo que el certificado no fue emitido por una
entidad certificadora colombiana reconocida por la DIAN. El poller intentara enviarla y fallara
(reintentando cada 30s) porque `DIAN_SOAP_ENDPOINT` sigue vacio — eso es lo esperado sin
credenciales de habilitacion reales.

## Limitaciones e items sin verificar (leer antes de un envio real)

1. **XAdES-BES vs EPES**: este modulo firma XAdES-BES. La DIAN ha exigido historicamente
   XAdES-**EPES** con un `SignaturePolicyId` especifico — **verificar el requisito vigente en el
   Anexo Tecnico antes de enviar a la DIAN real** (ver cabecera de `xades-xml-signer.ts`).
2. **Formato SOAP sin probar**: URL del servicio, nombres de operacion (`SendBillAsync`/
   `GetStatusZip`), forma de autenticacion, nombre de entrada del zip, y parseo de la respuesta
   en `dian-soap-client.ts` son la mejor comprension documentada publicamente, **no verificada**
   contra el WSDL/Anexo Tecnico vigente. Deliberadamente sin prueba automatizada (un mock ahi
   daria falsa confianza).
3. **Poller de una sola instancia**: `dian-submission-poller.ts` es un `setInterval` en memoria
   por instancia del proceso API. Si la API llega a correr en mas de una instancia (escalado
   horizontal), cada instancia enviaria/consultaria por su cuenta, duplicando envios. Aceptable
   para la etapa actual; antes de escalar horizontalmente esto necesita locking real (advisory
   lock de Postgres) o una cola — deliberadamente no implementado ahora.
4. Validacion del XML contra el XSD oficial UBL 2.1 de la DIAN (sigue sin hacerse).
5. **Verificar contra el Anexo Tecnico DIAN vigente**:
   - El orden exacto de concatenacion del CUFE y el formato de decimales
     (`application/cufe-generator.ts`).
   - La lista completa de codigos de impuesto (IVA/ICA ya llegan del calculo real de la venta;
     INC sigue fijo en 0, no hay ningun flujo que lo calcule).
   - El tipo de documento/numero correcto para "consumidor final" (`DIAN_GENERIC_FINAL_CONSUMER`).
   - Los codigos de esquema 06/07/08 usados en `<cac:WithholdingTaxTotal>` para
     RteFuente/ReteIVA/ReteICA (`ubl-invoice-xml-builder.ts`) — misma clase de estimacion sin
     confirmar que el resto de este punto.
6. **CUDE de notas (solo camino directo; con Factus el CUDE es el suyo)**: el orden de concatenacion (`application/cude-generator.ts`) y los
   codigos de tipo de nota (`DIAN_NOTE_TYPE_CODE` en `application/constants.ts`, "91"/"92") son
   la misma clase de estimacion sin verificar que el CUFE — confirmar contra el Anexo Tecnico
   antes de un envio real.
7. `DIAN_SOFTWARE_ID`/`DIAN_SOFTWARE_PIN` se envian en el sobre SOAP tal como estan documentados
   publicamente, pero su ubicacion/formato exacto dentro del sobre esta sin confirmar.
8. **Documento soporte (CUDS) por el camino directo — la parte MENOS verificada de todo el modulo**
   (con Factus, desde el 2026-11-24, el XML y el CUDS son los de Factus y estan verificados en su sandbox):
   - El **esquema XML** en `application/ubl-support-document-xml-builder.ts` reutiliza la forma
     UBL "Invoice" como aproximacion (mismo `InvoiceTypeCode` "05" que se cita habitualmente para
     este tipo de documento, pero sin confirmar contra el XSD/Anexo Tecnico real de documento
     soporte, que probablemente no sea identico al de factura). Tratar como placeholder.
   - El orden de concatenacion del CUDS (`application/cuds-generator.ts`) tiene aun menos
     documentacion publica disponible para contrastar que CUFE/CUDE.
   - El `documentType` del proveedor se asume siempre `"NIT"` (`GenerateElectronicSupportDocumentUseCase`)
     porque `Supplier` no distingue tipo de documento — un proveedor persona natural
     probablemente deberia llevar cedula (CC), no NIT. Sin verificar/sin campo dedicado todavia.
9. **RIDE (PDF)**: implementado para los 5 tipos (ver punto 13 de "Implementado"), pero:
   - El **contenido del QR** (`NumFac|FecFac|NitFac|ValFac|<codigo unico>`, ver
     `ride-data-mapper.ts`) es un formato best-effort **sin verificar** contra el que exige el
     Anexo Tecnico DIAN — que ademas espera que el QR apunte a una URL de consulta publica
     (`catalogo-vpfe.dian.gov.co` o similar) que no existe sin credenciales de produccion reales.
   - El **layout en si** (que campos van donde, tamaños, orden) es una interpretacion propia de lo
     que suele mostrar un RIDE, no una plantilla oficial de la DIAN.
   - El documento soporte no tiene desglose de lineas en su PDF porque su XML tampoco las tiene
     (ver punto 8 — hueco preexistente del builder, no ampliado por este RIDE).
   - No se descarga/embebe el logo de la empresa (`Company.logoUrl` existe pero no se usa aqui).
10. **Nomina electronica (CUNE) — la parte MAS especulativa de todo el modulo**:
    - El **esquema XML** en `application/dian-payroll-xml-builder.ts` es una estructura best-effort
      propia, **sin contrastar contra el XSD/Anexo Tecnico real** de la Resolucion 000013 de 2021
      (que es mucho menos publico que el de UBL de factura/notas). Tratar como placeholder.
    - El orden de concatenacion del CUNE (`application/cune-generator.ts`) tiene aun **menos**
      documentacion publica disponible para contrastar que CUFE/CUDE/CUDS.
    - `DianNominaSoapClient` asume un servicio DIAN separado del de facturacion, pero ni el
      endpoint ni los nombres de operacion (`SendNominaAsync`/`GetStatusNomina`) estan confirmados
      publicamente — a diferencia de `dian-soap-client.ts`, donde al menos el patron
      `SendBillAsync`/`GetStatusZip` es razonablemente citado. Sin prueba automatizada, mismo
      criterio que el cliente SOAP de facturacion.
    - **Numeracion sin resolucion DIAN**: se asume (entendimiento general, **sin verificar en
      este codigo**) que la nomina electronica no requiere un rango autorizado por la DIAN como
      si lo requiere facturacion, y se usa un contador simple (`Company.payrollElectronicSequence`)
      en su lugar. Si esto es incorrecto, hay que migrar nomina a usar
      `InvoiceNumberingResolution` como los demas tipos de documento.
    - **Retencion en la fuente**: el motor de calculo de nomina (`payroll-calculator.ts`) no
      calcula retencion en la fuente, por lo que el nodo correspondiente en el XML se envia fijo
      en `0.00`. No se implemento un calculo nuevo para no inventar una formula sin verificar.
    - `workerType`/`workerSubtype` en `Employee` tienen valores por defecto (`"01"`/`"00"`) sin
      verificar que sean los codigos DIAN correctos para el caso general.
    - `Company.municipalityCode` (codigo DANE del lugar de trabajo) es opcional y no se captura
      hoy en ningun formulario — el XML lo omite si no esta configurado. Ademas se asume una sola
      sede para todos los empleados, sin per-empleado.

## Nuevo diseño del PDF A4 (2026-12-06)

`renderRidePdf` se rediseñó al estilo de Siigo a pedido del usuario (el QR de 140 pt se veía enorme):
encabezado con logo + emisor + QR de 72 pt + recuadro del número y estado DIAN; recuadros de
adquirente y fechas/forma de pago; tabla con # de ítem, descripción con alto variable y salto de
página repitiendo el encabezado; totales en recuadro; total de ítems, **valor en letras**
(`application/amount-in-words.ts`) y observaciones; pie con resolución, CIIU, CUFE y la nota de
representación gráfica, pegado al final de la página. La tirilla térmica no cambió.

## Eventos RADIAN de facturas de proveedores — «Registro de eventos» (2026-12-18)

UI en Compras y gastos → **Registro de eventos** (mismo nombre que Siigo). Rutas en `electronic-invoicing.routes.ts`,
permiso `suppliers.manage`:

- `POST /purchases/:id/radian-events` `{ eventCode: "030"|"032"|"033"|"031", claimConceptCode?, person }`.
- `PUT /purchases/:id/cufe` para compras registradas sin el XML. No se puede cambiar el CUFE después de un evento aceptado.

**Cómo funciona.** `SendRadianEventUseCase` valida el orden con `nextRadianEvents` (domain/radian.ts):
1. 030 acuse de recibo.
2. 032 recibo del bien o servicio.
3. 033 aceptación expresa, o 031 reclamo (este exige el concepto 01-04).

Después de 033 o 031 la factura no admite más eventos. El 034 (aceptación tácita) no se envía: lo genera el emisor.

**Requisitos.** El evento solo se envía si:
- la compra tiene CUFE;
- la empresa usa Factus como proveedor tecnológico;
- la empresa tiene cargadas las credenciales de Factus.

El resultado (aceptado o rechazado, con el motivo) se guarda en `PurchaseRadianEvent`, que es inmutable, y se registra
en la auditoría como `RADIAN_EVENT_SENT`.

**`FactusRadianClient`.** Sigue la documentación de developers.factus.com.co/recepcion-de-documentos (leída el 2026-12-18):
1. Busca la factura en recepción con `GET /v2/receptions/bills?filter[cufe]=`.
2. Si no está, la carga con `POST /v2/receptions/upload { track_id: cufe }`.
3. Emite el evento con `PATCH /v2/receptions/bills/:id/radian/events/:codigo`.

Detalles del cuerpo y de las respuestas:
- El cuerpo usa los campos de la documentación: `identification_document_code` (códigos DIAN, 31 = NIT, con `dv`),
  `identification`, `first_name`, `last_name`, `job_title`, `organization_department` y `claim_concept_code`.
- Factus no documenta el cuerpo de las respuestas. Por eso cualquier 2xx se toma como aceptado, y el motivo de un
  rechazo se lee de `message` y `errors`.
- Contradicción en la documentación: la página de eventos dice que el `dv` aplica con el código 6, pero su tabla de
  tipos de documento usa 31 para NIT. El cliente envía el `dv` con 31 o con 6.

**Sin verificar contra Factus (ni sandbox ni producción).** Probar primero en el sandbox con un CUFE real de una
factura recibida, antes de usarlo con un cliente.
