# Modulo: Contabilidad

Estado: **plan de cuentas, comprobantes, contabilizacion automatica de nomina/venta/compra/abono a
proveedor/ajuste de caja/gasto operativo/cobro de cuenta por cobrar, reportes (libro mayor,
Balance General, Estado de Resultados, flujo de caja), conciliacion bancaria (manual, con
sugerencia de matches), cierre de periodo, retenciones (RteFuente/ReteICA/ReteIVA) en ventas y
compras y centros de costo, todo implementado.**

## Modelos (`packages/database/prisma/schema/accounting.prisma`)

- `ChartOfAccounts` — plan de cuentas jerarquico (`AccountType`: ASSET/LIABILITY/EQUITY/INCOME/EXPENSE).
- `JournalEntry` + `JournalEntryLine` — comprobantes (libro diario), con `sourceType`/`sourceId`
  para trazar el origen (venta, compra, nomina, abono, ajuste de caja, ajuste manual).
- `FinancialPeriod` — control de periodos abiertos/cerrados por mes (iteracion 15, ver punto 8 mas
  abajo).
- `BankAccount`, `BankTransaction`, `BankReconciliation` + `BankReconciliationItem` — conciliacion
  bancaria.
- `WithholdingConcept` — conceptos de retencion configurables por empresa (RteFuente/ReteICA/
  ReteIVA, codigo/nombre/tarifa%), aplicados en `SaleWithholding`/`PurchaseWithholding`
  (`packages/database/prisma/schema/pos.prisma` / `suppliers.prisma`) con la tarifa snapshoteada
  al momento de aplicarse (ver punto 9).
- `CostCenter` — catalogo simple por empresa (codigo/nombre/activo, mirror de `WithholdingConcept`)
  para etiquetar comprobantes por area/proyecto (item 34, ver punto 10).

## Implementado

1. CRUD del plan de cuentas (`ChartOfAccountsRepository` + `CreateAccountUseCase`).
   Jerarquia por `parentId`, `level` calculado automaticamente. **PUC precargado y activacion por
   catalogo** (iteracion 43, item 44 de docs/ALCANCE.md, ver punto 11 mas abajo) — cada empresa
   arranca con la jerarquia completa del plan de cuentas ya creada; una cuenta se crea a mano solo
   si el usuario necesita algo fuera del catalogo estandar.
2. Comprobantes manuales: creacion con validacion de partida doble (debitos = creditos, no
   ambos en la misma linea, cuenta debe `acceptsEntries`), posteo (`DRAFT -> POSTED`) y
   anulacion (`PostJournalEntryUseCase` / `VoidJournalEntryUseCase`).
3. Generacion automatica de comprobantes al ocurrir el hecho economico, cada uno con sus
   cuentas estandar (`upsertByCode`, se crean solas la primera vez que se usan):
   - `PostPayrollJournalEntryUseCase` — nomina: devengado + aportes patronales + provisiones
     vs neto a pagar + retenciones + pasivos. Se invoca desde `ApprovePayrollUseCase` al
     aprobar el periodo (`modules/payroll`).
   - `PostSaleJournalEntryUseCase` — venta completada (`CreateSaleUseCase` /
     `AuthorizeDiscountUseCase` en `modules/pos/sale`): debito Caja/Bancos/Clientes segun el
     metodo de pago registrado, credito Ingresos por ventas + IVA generado (cuenta 2408).
   - `PostPurchaseJournalEntryUseCase` — compra registrada (`CreatePurchaseUseCase` en
     `modules/suppliers`): debito Inventario + IVA descontable (misma cuenta 2408, que el PUC
     colombiano netea entre IVA generado y descontable), credito Proveedores nacionales.
   - `PostSupplierPaymentJournalEntryUseCase` — abono a una cuenta por pagar
     (`RegisterSupplierPaymentUseCase` en `modules/suppliers`): debito Proveedores nacionales,
     credito Caja general (metodo `CASH`) o Bancos (cualquier otro metodo).
   - `PostCashSessionAdjustmentJournalEntryUseCase` — diferencia de un arqueo de caja
     (`CloseCashSessionUseCase` en `modules/cash/cash-session`): sobrante (contado > esperado)
     debito Caja / credito cuenta nueva `4295 Diversos (otros ingresos)`; faltante (contado <
     esperado) debito cuenta nueva `5195 Diversos (gastos)` / credito Caja. Sin comprobante si la
     diferencia es cero.
   - `PostExpenseJournalEntryUseCase` — gasto operativo registrado (`CreateExpenseUseCase` en
     `modules/expenses`, item 30 de `docs/ALCANCE.md`): debito la cuenta de la
     `ExpenseCategory` (autocreada dinamicamente con `upsertByCode` a partir de su
     `accountCode`/`name` — el unico `Post*JournalEntryUseCase` del repo donde la cuenta de gasto
     no es fija de antemano en `STANDARD_ACCOUNTS`) + debito `2408` IVA descontable si aplica,
     credito Caja o Bancos por el total. Sin comprobante si el total es cero. Un gasto siempre se
     paga completo al registrarse (sin cuentas por pagar de gastos, decision de alcance explicita
     — ver `modules/expenses/README.md`).
   - `PostReceivableCollectionJournalEntryUseCase` — cobro (abono en persona o pago en línea
     confirmado por webhook) sobre una `AccountReceivable` (`modules/collections`, item 31 de
     `docs/ALCANCE.md`): débito Caja (método `CASH`) o Bancos (cualquier otro método), crédito
     `1305 Clientes` — espejo exacto de `PostSupplierPaymentJournalEntryUseCase`. La cuenta por
     cobrar en sí no dispara contabilización propia al crearse: la venta a crédito que la origina
     ya debitó "Clientes" al completarse (mecanismo `method: "CREDIT"` que ya existía en
     `PostSaleJournalEntryUseCase`, ver `modules/collections/README.md`).
4. Anulacion de un comprobante desde otro modulo: `VoidJournalEntryUseCase` (generico, ya
   existia) se exporta desde `accounting.container.ts` como `voidJournalEntryUseCase` para que
   `CancelPurchaseUseCase` (`modules/suppliers`) pueda anular el comprobante de una compra
   cancelada.
5. Reportes (`AccountingReportsService`), derivados de las lineas de comprobantes `POSTED`:
   - Libro mayor, Balance General y Estado de Resultados (ya existian).
   - `getCashFlow(from, to)` — **flujo de caja simplificado**: entradas/salidas de `CashMovement`
     (`SALE_IN`/`INCOME`/`DEPOSIT` = entrada, `EXPENSE`/`WITHDRAWAL` = salida, agregado via un
     metodo nuevo `sumMovementsByType` en `ICashSessionRepository`) y de `BankTransaction`
     (`CREDIT` = entrada, `DEBIT` = salida — **convencion elegida y documentada en
     `domain/bank-transaction.repository.ts`**, no hay ninguna previa en el codebase que lo
     defina). **No es un Estado de Flujo de Efectivo formal** (metodo indirecto desde el Estado
     de Resultados) — es un resumen directo de movimientos de caja/banco en el periodo, mucho mas
     simple. `GET /reports/cash-flow?from=&to=`.
6. Conciliacion bancaria (manual, con sugerencia de matches por monto/fecha — iteracion 20):
   - `POST /bank-accounts`, `GET /bank-accounts` — alta/listado de cuentas bancarias.
   - `POST /bank-accounts/:id/transactions`, `GET /bank-accounts/:id/transactions` — alta manual
     de una linea de extracto (no hay integracion real con ningun banco) y su listado.
   - `POST /bank-accounts/extract-statement` (`ExtractBankStatementUseCase`,
     `ClaudeStatementExtractionService`) — lectura automatica de extractos via Claude (vision +
     salida estructurada con Zod), mismo patron que `POST /purchases/extract` del modulo
     suppliers: sube una foto/PDF del extracto, el modelo devuelve la lista de movimientos
     (fecha/descripcion/monto/DEBIT-CREDIT) y filas ilegibles quedan en `warnings` en vez de
     inventarse. **Nunca crea ningun `BankTransaction` solo** — el usuario revisa, desmarca lo que
     no corresponda y confirma; cada fila seleccionada se registra con el
     `POST /bank-accounts/:id/transactions` de arriba (sin endpoint de alta masiva propio).
     Conectado a la UI (`BankingPage.tsx` → pestaña Movimientos, con una cuenta seleccionada →
     boton "Leer extracto (foto/PDF)"). **NO PROBADO contra un extracto real** — verificado solo
     que el endpoint completo (ruta/permiso/validacion/caso de uso/llamada a Claude) esta bien
     conectado; la extraccion real quedo bloqueada por saldo insuficiente en la cuenta de
     `ANTHROPIC_API_KEY` (mismo aviso que aplica hoy a la lectura de facturas de compra).
   - `POST /bank-reconciliations` — inicia una conciliacion (`IN_PROGRESS`) para una cuenta y
     periodo; recibe `statementBalance` (saldo del extracto) y `bookBalance` (saldo segun libros)
     **como datos de entrada, no derivados del libro mayor** — no hay ningun enlace en el schema
     entre `BankAccount` y una cuenta especifica de `ChartOfAccounts`.
   - `GET /bank-reconciliations/:id/suggested-matches` (iteracion 20,
     `SuggestBankReconciliationMatchesUseCase`) — compara cada `BankTransaction` sin conciliar de
     la cuenta contra las lineas de comprobantes `POSTED` de la empresa dentro de una ventana de
     ±5 dias del periodo de la conciliacion, por **monto exacto** (no hay forma de filtrar por
     cuenta contable, ver punto anterior). `confidence: "EXACT"` si ademas la fecha coincide
     exactamente, `"PROBABLE"` si esta dentro de la ventana. **Desempate por similitud de texto**
     (iteracion 44, `description-similarity.ts`): cuando varias lineas candidatas quedan a la
     misma distancia de fecha (o muy cerca), el candidato elegido ya no es "el primero que
     aparezca en la lista" sino el que comparte mas palabras con la descripcion de la transaccion
     bancaria (indice de Jaccard sobre tokens, sin tildes/mayusculas/conectores comunes) — una
     coincidencia de texto perfecta puede compensar como maximo 1 dia de diferencia de fecha,
     nunca mas (`SIMILARITY_TIEBREAK_WEIGHT`), asi que la fecha sigue siendo la señal principal.
     Cada sugerencia expone `descriptionSimilarity` (0..1), aunque la UI (ver mas abajo) no lo
     muestra en pantalla -- es una señal interna de desempate, no algo que un contador necesite
     leer directamente. **Conectado a la UI** (`BankingPage.tsx` → pestaña "Conciliaciones", al
     expandir una conciliacion `IN_PROGRESS`): lista cada sugerencia con monto/fechas/comprobante y
     una pildora "Exacta"/"Probable", con un boton "Confirmar" que llama al endpoint de match de
     abajo con los ids ya resueltos (el formulario de ids a mano sigue disponible debajo, para los
     casos que el sugeridor no cubre). Al confirmar se refresca tambien la lista de sugerencias, asi
     que el item confirmado desaparece solo.
     Heuristica greedy (una linea no se sugiere dos veces; ver comentario en el caso de uso) — es
     de solo lectura, no crea ningun `BankReconciliationItem`, el usuario confirma cada sugerencia
     con el endpoint de match de abajo. Excluye transacciones ya `reconciled` y lineas ya usadas en
     cualquier conciliacion `matched: true` de la empresa. Sigue siendo estrictamente 1 a 1 — una
     transaccion que en la realidad corresponde a la suma de varios comprobantes (pago partido, o
     el banco descontando una comision aparte) no se sugiere; soportarlo requeriria que
     `BankReconciliationItem` deje de ser un par 1:1 y tocar tambien el endpoint de match, no solo
     el sugeridor.
   - `POST /bank-reconciliations/:id/match` — el usuario elige que `BankTransaction` corresponde
     a que `JournalEntryLine` (ambos opcionales/independientes, tipicamente a partir de una
     sugerencia de arriba, pero tambien se puede llamar a mano); crea el
     `BankReconciliationItem` y marca `BankTransaction.reconciled = true` si aplica.
   - `POST /bank-reconciliations/:id/close` — `IN_PROGRESS -> COMPLETED`. **No exige que la
     diferencia sea cero** — la diferencia final (`statementBalance - bookBalance`) queda visible
     en la respuesta para que el usuario decida.
   - `GET /bank-reconciliations`, `GET /bank-reconciliations/:id`.
7. Auditoria: `ACCOUNT_CREATED`, `JOURNAL_ENTRY_CREATED`, `JOURNAL_ENTRY_POSTED`,
   `JOURNAL_ENTRY_VOIDED`, `BANK_ACCOUNT_CREATED`, `BANK_TRANSACTION_REGISTERED`,
   `BANK_RECONCILIATION_STARTED`, `BANK_RECONCILIATION_ITEM_MATCHED`, `BANK_RECONCILIATION_CLOSED`,
   `FINANCIAL_PERIOD_CLOSED`, `FINANCIAL_PERIOD_REOPENED`.
8. **Cierre de periodo** (`FinancialPeriod`, iteracion 15):
   - `POST /financial-periods/:year/:month/close` — exige que no existan comprobantes `DRAFT` con
     fecha dentro de ese mes (deben publicarse o anularse primero). Crea/actualiza la fila
     `FinancialPeriod` a `CLOSED`.
   - `POST /financial-periods/:year/:month/reopen` — vuelve a `OPEN` (correccion puntual); falla
     si el periodo nunca se cerro.
   - `GET /financial-periods?year=` — historial (solo aparecen periodos que se cerraron alguna
     vez; un mes sin fila esta implicitamente `OPEN`).
   - El bloqueo real vive en `CreateJournalEntryUseCase` (punto unico de creacion de comprobantes,
     tanto manuales como los automaticos de venta/compra/nomina/abono/ajuste de caja): rechaza
     con `409 CONFLICT` cualquier comprobante nuevo con `date` dentro de un periodo `CLOSED`.
   - **No genera asiento de cierre** (traslado de ingresos/gastos a una cuenta de utilidades
     retenidas) — el Balance General ya calcula la utilidad acumulada dinamicamente hasta la
     fecha de corte (`AccountingReportsService.getBalanceSheet`), asi que "cerrar" aqui es un
     bloqueo de edicion sobre el periodo, no un cierre contable formal de libros.
   - No exige que las cuentas bancarias de la empresa esten conciliadas para ese mes (a
     diferencia de lo que se especulaba antes de implementarlo) — se dejo como una validacion
     mas simple y explicita (sin drafts pendientes) para no acoplar el cierre a que la empresa
     use conciliacion bancaria en absoluto.

9. **Retenciones en ventas y compras** (`WithholdingConcept`, item 29 de `docs/ALCANCE.md`):
   - `WithholdingConcept` es un catalogo por empresa (`GET/POST /withholding-concepts`,
     `PATCH /withholding-concepts/:id`, `POST /withholding-concepts/:id/deactivate`, gateados por
     `accounting.manage`/`.read` — no se creo un permiso nuevo). Cada empresa arranca con 6
     conceptos por defecto (`packages/database/src/seed-withholding-concepts.ts`, sembrados desde
     `RegisterCompanyUseCase` al registrarse y con backfill en `seedBase()` para empresas ya
     existentes): compras/servicios/honorarios/arrendamientos (RETEFUENTE, tarifas de mercado
     comunes), un ICA generico **que cada empresa debe ajustar a su municipio/actividad**
     (la tarifa real varia demasiado para tener un default correcto) y ReteIVA 15%. No hay
     tabla de codigo por municipio ni de conceptos DIAN completos — es deliberadamente simple.
   - **Una cuenta contable fija por tipo (no por concepto)**: 3 nuevas para ventas
     (135515/135517/135518, ASSET — "anticipo de impuestos", porque quien retiene es el
     *cliente*, es plata que Contapro puede descontar en su propia declaracion) y 3 para compras
     (236540/236801/236705, LIABILITY — porque aqui es Contapro quien retiene *a su proveedor*,
     un pasivo pendiente de declarar/pagar a la DIAN). Igual que la cuenta `2408` de IVA, se
     autocrean con `upsertByCode` la primera vez que se usan.
   - **Ventas** (`PostSaleJournalEntryUseCase`): `Sale.total` sigue siendo el bruto legal de la
     factura; lo que cambia es cuanto efectivo se cobra realmente (`netTotal = total -
     retentionTotal`, comparado contra los pagos registrados en vez de `total`) y que aparecen
     lineas debito nuevas por cada tipo de retencion con monto > 0.
   - **Compras** (`PostPurchaseJournalEntryUseCase` + `PrismaPurchaseRepository.create`):
     `AccountPayable.amount`/`.balance` quedan **netos de retencion desde su creacion** — es el
     unico cambio real que hizo falta para que abonos (`RegisterSupplierPaymentUseCase`) y
     cancelacion (`CancelPurchaseUseCase`) sigan funcionando sin ninguna modificacion: ambos ya
     operaban solo sobre `AccountPayable.balance`, nunca sobre `Purchase.total`. Verificado en
     vivo: compra con ReteICA, abono de la cuenta neta, cancelacion con reverso completo del
     abono y del comprobante — sin tocar esos dos casos de uso.
   - **Limitacion deliberada, igual que ya acepta el codigo para `2408`**: las 6 cuentas de
     retencion solo acumulan saldo, no existe ningun flujo de "declarar/pagar la retencion a la
     DIAN" — quedaria para una futura iteracion de gastos/obligaciones fiscales.
   - Verificado en vivo end-to-end contra Postgres local: los 6 conceptos por defecto llegan
     correctamente aislados por empresa (ver nota de seguridad abajo), venta con RteFuente
     (comprobante balanceado, `netTotal` cobrado en efectivo), XML UBL con bloque
     `<cac:WithholdingTaxTotal>` y CUFE con ICA distinto de una venta sin retencion, compra con
     ReteICA (`AccountPayable` neto), abono contra esa cuenta neta, cancelacion con reverso
     completo, concepto inactivo rechazado (422), concepto inexistente/de otra empresa rechazado
     (404), y venta con retencion dentro de un periodo cerrado sigue bloqueada (409).
   - **Nota de seguridad encontrada y corregida durante esta misma iteracion**: `WithholdingConcept`
     se agrego sin registrarlo en `TENANT_MODELS`
     (`apps/api/src/shared/prisma/tenant.extension.ts`) — el `list()` del repositorio (`findMany`
     sin `companyId` en el `where`) devolvia los conceptos de **todas** las empresas mezclados,
     detectado en la verificacion en vivo (30 filas en vez de 6 para la empresa demo). Corregido
     agregando `"WithholdingConcept"` al set; `create()`/`findByIdOrThrow()` ya pasaban
     `companyId` explicito y nunca estuvieron expuestos. Mismo tipo de hallazgo que la auditoria
     de seguridad de la iteracion 25 (ver fila "Seguridad" en `docs/ALCANCE.md`) — recordatorio de
     que todo modelo nuevo con `companyId` debe agregarse ahi, el propio comentario del archivo lo
     advierte pero es facil de pasar por alto.
   - Facturacion electronica: ver `electronic-invoicing/README.md` (bloque `WithholdingTaxTotal`
     en el XML de venta, ICA wireado en el CUFE). El documento soporte de compras (proveedor no
     obligado a facturar) **no** lleva retenciones todavia — seguimiento menor pendiente, mismo
     patron de archivo que el de venta una vez se necesite.

10. **Centros de costo** (`CostCenter`, item 34 de `docs/ALCANCE.md`):
    - Hallazgo que fijo el diseño: `JournalEntry.branchId` (presente desde la iteracion 1) es el
      precedente de "campo de segmentacion que nunca se uso" — se persiste al crear el comprobante
      pero ningun reporte lo filtra ni existe selector en la UI. Para no repetir ese error, el
      filtro en reportes se trato como parte obligatoria de este item, no un extra.
    - `GET/POST /cost-centers`, `PATCH /cost-centers/:id`, `POST /cost-centers/:id/deactivate`
      (gateados por `accounting.manage`/`.read`, sin permiso nuevo) — calco exacto de
      `WithholdingConcept` (mismos 4 casos de uso, mismo repositorio, sin `type`/`ratePercent`).
    - `JournalEntry.costCenterId` (nullable, sin FK declarada — mismo criterio que `accountId`/
      `branchId`) se puede etiquetar en dos caminos, ambos contenidos a proposito:
      1. Comprobante manual (`POST /journal-entries`, `createJournalEntrySchema.costCenterId`).
      2. Gasto operativo (`modules/expenses`, item 30) — el caso de uso de libro de texto para
         centros de costo (arriendo/servicios/honorarios por sucursal o proyecto); al ser un
         registro 1:1 sin carrito, agregar el campo fue un cambio pequeño con valor real
         inmediato. `CreateExpenseUseCase` valida que el centro de costo exista y este activo
         (mismo criterio que ya usa para `ExpenseCategory`) y lo pasa tal cual a
         `PostExpenseJournalEntryUseCase`, que no toca ninguna cuenta/monto.
      - **Fuera de alcance a proposito**: los otros 7 `Post*JournalEntryUseCase` (venta, compra,
        nomina, devolucion, abono a proveedor, cobro, ajuste de caja) — `branchId` ya es su
        dimension natural; agregarles centro de costo exigiria sumar el concepto tambien a cada
        dominio de origen (carrito de venta, nomina por empleado, etc.), una expansion mucho mayor
        no justificada por este item.
    - `CreateJournalEntryUseCase` valida el centro de costo (existe + activo) igual que ya valida
      cada `accountId` de las lineas — rechaza uno inexistente (404) o inactivo (422).
    - **Reportes**: `AccountingReportsService.getIncomeStatement`/`getLedger` ganan un parametro
      `costCenterId` opcional, propagado hasta `IJournalEntryRepository.listPostedLines` (filtra
      por `journalEntry.costCenterId` en el `where` anidado — se omite del todo cuando no se pasa,
      sin cambiar el comportamiento existente). Balance General y Flujo de caja **no** ganan este
      filtro (la practica contable estandar segmenta el Estado de Resultados por centro de costo,
      no las cuentas de balance).
    - UI web (`/accounting`): pestaña nueva "Centros de costo" (CRUD), selector en el comprobante
      manual, selector de filtro en Estado de Resultados y Libro Mayor (mismo patron que el
      selector de cuenta que el Libro Mayor ya tenia). `modules/expenses`: selector en el
      formulario de registrar gasto, columna en la tabla de gastos.
    - Verificado en vivo end-to-end: dos centros de costo, comprobante manual y gasto etiquetados
      cada uno con uno distinto, Estado de Resultados y Libro Mayor filtrados muestran exactamente
      las lineas del centro seleccionado (y todo sin filtrar), centro de costo inactivo rechazado
      (422), inexistente rechazado (404), aislamiento multi-tenant del catalogo, regresion
      confirmada (comprobante sin `costCenterId` sigue devolviendo `null`). Los 182 tests previos
      del repo no se rompieron (9 nuevos: `create-journal-entry.use-case.spec.ts` nuevo,
      `create-expense.use-case.spec.ts` y `post-expense-journal-entry.use-case.spec.ts`
      extendidos).

11. **PUC precargado y activacion por catalogo** (`seedDefaultChartOfAccounts`,
    `packages/database/src/seed-chart-of-accounts.ts`, iteracion 43, item 44 de
    `docs/ALCANCE.md`):
    - Cada empresa nueva arranca con la jerarquia completa del PUC ya creada (clase -> grupo ->
      cuenta -> subcuenta), sembrada por `RegisterCompanyUseCase` y con backfill en `seedBase()`
      para empresas que ya existian (mismo patron que `seedDefaultWithholdingConcepts`/
      `seedDefaultExpenseCategories`, con las mismas dos llamadas agregadas ademas a mano en
      `seed.ts` para la empresa demo — su `company.upsert` corre DESPUES de `seedBase()`, asi que
      el backfill de ese archivo no la alcanza en un `pnpm db:seed` desde cero).
    - **No es la codificacion oficial completa del Decreto 2650** (esa tiene miles de cuentas
      auxiliares irrelevantes para una pyme de comercio) — es un PUC simplificado para pymes de
      comercio/servicios, sin verificar contra un contador real (mismo criterio de honestidad que
      `DEFAULT_WITHHOLDING_CONCEPTS`/`DEFAULT_EXPENSE_CATEGORIES`). Cubre clases 1-6; se omiten
      clase 7 (costos de produccion/manufactura) y 8-9 (cuentas de orden), fuera del alcance
      actual del producto. Los ~25 codigos que el motor contable ya usaba de antemano
      (`STANDARD_ACCOUNTS` en cada `Post*JournalEntryUseCase`) quedan **activos desde el
      registro**; el resto del catalogo (unas 65 cuentas mas) queda **inactivo** hasta que el
      usuario lo active.
    - `ChartOfAccounts.isActive` ya existia en el schema (default `true`) pero no se usaba en
      ningun lado — ni un endpoint para cambiarlo ni un chequeo que lo respetara. Ahora
      `CreateJournalEntryUseCase` rechaza (422) un comprobante que use una cuenta inactiva, y
      `POST /chart-of-accounts/:id/activate` / `.../deactivate` (permiso `accounting.manage`,
      `SetAccountActiveUseCase`) permiten cambiarla desde el catalogo.
    - `upsertByCode` (usado por todos los `Post*JournalEntryUseCase` para resolver sus cuentas
      estandar) ahora reactiva sola una cuenta que el usuario haya desactivado a mano si el motor
      contable la vuelve a necesitar — mismo criterio que "se crean solas la primera vez que se
      usan", ahora extendido a "se reactivan solas si hace falta".
    - UI web (`/accounting`, pestaña "Plan de cuentas"): buscador por codigo o nombre
      (`AccountCombobox`, cascada por prefijo — escribir "15" filtra ese grupo y todas sus
      cuentas) que reemplaza el `<select>` plano en los tres lugares donde se elegia una cuenta
      (cuenta padre al crear una cuenta nueva, lineas de un comprobante manual, filtro de cuenta
      del libro mayor); tabla del catalogo con boton "Activar"/"Desactivar" por fila (solo en
      cuentas que admiten movimientos).
    - El codigo `5135` tiene una tension pre-existente entre `PostCommissionJournalEntryUseCase`
      ("Comisiones") y la categoria de gasto "Servicios publicos" de
      `DEFAULT_EXPENSE_CATEGORIES` (mismo codigo, dos nombres distintos segun quien lo cree
      primero via `upsertByCode`) — el PUC precargado le da el nombre "Comisiones" por ser el que
      ya estaba activo de antemano; no afecta el registro de un gasto de esa categoria porque la
      descripcion de esa linea del comprobante toma el nombre de la categoria, no el de la
      cuenta.
    - Verificado con `tsc --noEmit` + `vitest run` (268 tests, 1 nuevo: rechazo de una linea
      contra una cuenta inactiva) en todo `apps/api`, y `tsc -b && vite build` en `apps/web`.
    - **Cuenta base vs. subcuenta/auxiliar** (mismo dia, a pedido del usuario): convencion PUC
      real — la cuenta base (clase/grupo/cuenta) es solo de clasificacion, el movimiento
      transaccional queda en la subcuenta/auxiliar. `CreateAccountUseCase` ahora, al crear una
      cuenta con `parentId`, desactiva `acceptsEntries` de la cuenta padre si esta en nivel
      clase/grupo/cuenta (nivel ≤ 3) y hoy admite movimientos (`disableDirectEntries`, nuevo en
      `IChartOfAccountsRepository`, idempotente). **Alcance deliberadamente acotado** (decidido
      con el usuario via pregunta explicita, para no reescribir el motor ya verificado): las ~20
      cuentas de 4 digitos que los 9 `Post*JournalEntryUseCase` usan de antemano
      (`ENGINE_MANAGED_ACCOUNT_CODES` en `create-account.use-case.ts`) quedan exentas — si el
      usuario les agrega una subcuenta propia, la cuenta base sigue admitiendo movimientos
      directos para no romper la contabilizacion automatica de ventas/compras/nomina/etc. Una
      subcuenta (nivel 4, `111005` por ejemplo) o auxiliar (nivel 5+) que gane su propio hijo NO
      se desactiva — solo la cuenta base de 4 digitos pierde `acceptsEntries`, subcuentas y
      auxiliares pueden seguir admitiendo movimiento segun la necesidad del usuario, tengan o no
      mas detalle debajo. Auditado (`ACCOUNT_ENTRIES_DISABLED`). UI: nota explicativa agregada en
      el formulario "Nueva cuenta"; el resto de la UI (buscador, boton Activar/Desactivar) no
      necesito cambios porque ya filtraba por `acceptsEntries`. Verificado en vivo: crear una
      subcuenta bajo `1524 Equipo de oficina` (no gestionada por el motor) desactivo `1524`; crear
      una bajo `1105 Caja general` (si gestionada) no la desactivo. 5 tests nuevos
      (`create-account.use-case.spec.ts`, no existia antes) — 273 en total.
    - **Editar cuenta bloqueado para cuentas principales** (mismo dia, a pedido del usuario):
      `PATCH /chart-of-accounts/:id` (`UpdateAccountUseCase`, solo renombra `name`) rechaza
      (422) cualquier cuenta de nivel ≤ `MAX_PRINCIPAL_ACCOUNT_LEVEL` (clase/grupo/cuenta, la
      misma constante que ya usaba `CreateAccountUseCase` para decidir si desactivar
      `acceptsEntries` del padre — se extrajo a `chart-of-accounts.repository.ts` para que ambos
      casos de uso compartan la misma frontera). Solo subcuentas/auxiliares (nivel > 3) se pueden
      renombrar. UI: boton "Editar" nuevo en el catalogo, visible solo en esas filas; edicion en
      linea igual que Retenciones/Centros de costo. Auditado (`ACCOUNT_UPDATED`). Verificado en
      vivo: renombrar `135515` (subcuenta) funciono, renombrar `1105 Caja general` (cuenta
      principal) fue rechazado con el mensaje esperado. 5 tests nuevos
      (`update-account.use-case.spec.ts`, no existia antes) — 278 en total.
    - **Balance General con/sin código y con/sin terceros** (mismo día, a pedido del usuario):
      `GET /reports/balance-sheet?byThirdParty=true` desglosa las cuentas `1305 Clientes` y
      `2205 Proveedores` en una fila por tercero en vez de un solo total —
      `THIRD_PARTY_BREAKDOWN_ACCOUNT_CODES` en `domain/third-party-resolver.ts` limita el alcance
      a esas dos cuentas porque son las únicas con un cliente/proveedor identificable de punta a
      punta en el schema; el resto de cuentas (Caja, Bancos, Inventarios, Gastos, etc.) no tienen
      ningún tercero asociado. `IThirdPartyResolver`/`PrismaThirdPartyResolver` resuelven el
      tercero de cada línea según el `sourceType`/`sourceId` de su comprobante (`Sale`, `Return`,
      `Purchase` directo; `SupplierPayment`→`AccountPayable`, `AccountReceivablePayment`→
      `AccountReceivable` con un salto extra) — batcheado, sin N+1. Una línea cuyo origen no
      resuelve a ningún tercero (venta de consumidor final, ajuste manual, etc.) cae en la fila
      "Sin tercero identificado" en vez de perderse; la suma de todas las filas de una cuenta
      siempre cuadra con el total agregado (verificado en `accounting-reports.service.spec.ts`,
      no existía antes — 4 tests nuevos, 282 en total). `PostedLineAggregate` ganó `sourceType`/
      `sourceId` (ya se traían del join con `journalEntry`, solo faltaba exponerlos). "Con
      código" es un toggle puramente de UI (`AccountingReportsService` siempre devuelve `code` y
      `name` por separado, no hace falta tocar el backend). Verificado en vivo contra la empresa
      demo: el desglose por tercero de `1305`/`2205` suma exactamente el mismo total que la vista
      agregada.

12. **Importacion del plan de cuentas propio desde Excel/CSV** (item 48 de `docs/ALCANCE.md`,
    2026-10-07): `POST /chart-of-accounts/import` (`ImportChartOfAccountsUseCase`, permiso
    `accounting.manage`), pensado para el cliente que llega con el catalogo de su contador (NIIF o
    PUC extendido con sus subcuentas). NIIF no trae un catalogo oficial en Colombia -- casi todos
    parten de los codigos del PUC --, asi que se trabaja por codigo sobre el PUC precargado del
    punto 11: codigo existente se activa si estaba inactivo y, si es subcuenta/auxiliar (nivel > 3),
    se renombra con el nombre del archivo; las principales (clase/grupo/cuenta) conservan el nombre
    PUC (son fijas, misma regla que `UpdateAccountUseCase`) y la diferencia se informa en
    `principalNamesKept`. Codigo nuevo se crea con `CreateAccountUseCase` debajo del prefijo mas
    largo que exista en Contapro o en el mismo archivo (110505 -> 1105), asi que el padre deja de
    admitir movimientos igual que al crear la subcuenta a mano y `resolvePostingAccount` sigue
    llevando la contabilizacion automatica al auxiliar correcto. Clases 8 y 9 (cuentas de orden) se
    omiten con aviso (`skipped`) porque `AccountType` no las modela; clase 7 entra como `EXPENSE`
    si el archivo trae su clase/grupo. Codigos "1105.05"/"11 05 05" se normalizan; nombres que solo
    difieren en tildes/mayusculas no cuentan como cambio. Todo o nada a nivel de validacion
    (codigo/nombre faltante, codigo con letras, repetido, sin cuenta padre), con `dryRun` de vista
    previa; las cuentas de Contapro que no estan en el archivo no se tocan. UI: tarjeta "Importar tu
    plan de cuentas desde Excel" arriba de "Nueva cuenta" en Contabilidad -> Plan de cuentas, con
    plantilla descargable; el lector de Excel (`apps/web/src/lib/spreadsheet.ts`) es el mismo de la
    importacion de productos. Verificado: 6 specs + carga real contra Postgres local (jerarquia,
    nivel, `acceptsEntries` del padre, activacion, segunda carga sin cambios) + prueba de la
    pantalla en Chrome con un .xlsx con fila de titulo y codigos guardados como numero. **No
    resuelve NIIF completo**: los estados financieros siguen con nombre/formato PUC y no hay
    ajustes NIIF vs. fiscal -- eso queda pendiente y necesita validacion de un contador.

## Que falta implementar

1. Flujo de caja como Estado de Flujo de Efectivo formal (metodo indirecto desde el Estado de
   Resultados) — hoy es un resumen directo simplificado.
2. Retenciones en el documento soporte electronico de compras (ver punto 9 de "Implementado").
3. ~~Flujo de declarar/pagar las retenciones~~: hecho el 2026-11-24 (ver "Formulario 350" abajo). La
   ReteICA (236801) se declara al municipio y sigue sin flujo de pago.
4. Centro de costo solo se puede etiquetar en comprobantes manuales y gastos operativos — no en
   venta/compra/nomina/devolucion/abono/cobro/ajuste de caja (ver punto 10, decision de alcance
   explicita). Balance General y Flujo de caja tampoco filtran por centro de costo.
5. El PUC precargado (punto 11) es un catalogo simplificado, no la codificacion oficial completa
   del Decreto 2650 — sin verificar contra un contador real.
6. El sugeridor sigue siendo estrictamente 1 a 1 (una transaccion ↔ un comprobante). No sugiere
   pagos partidos (una transaccion que en la realidad corresponde a la suma de varios
   comprobantes, o viceversa) — soportarlo requeriria que `BankReconciliationItem` deje de ser un
   par 1:1, tocando tambien `AddBankReconciliationMatchData`/el endpoint de match, no solo el
   sugeridor.

## Cierre contable anual — 2026-11-24

`AnnualClosingUseCase` (`GET/POST /accounting/annual-closing`, Contabilidad -> Periodos -> "Cierre contable anual"):
un comprobante del 31 de diciembre (`type CLOSING`, `sourceType AnnualClosing`, `sourceId` = año) que deja en cero
cada cuenta de ingresos (debito) y de gastos y costos (credito) con su saldo del año, y lleva la diferencia a **3605
Utilidad del ejercicio** o **3610 Perdida del ejercicio**. Antes no existia: el Balance acumulaba "resultados sin
cerrar" de todos los años.
- Uno por año; para rehacerlo se anula el comprobante en el Libro Diario (`buildClosingLines` ignora cierres previos).
- Diciembre tiene que estar abierto y sin borradores (el comprobante lleva fecha del 31). Hacerlo despues de
  registrar el impuesto de renta.
- El Estado de Resultados (y por tanto los estados NIIF) excluye este comprobante: el año cerrado sigue mostrando sus
  ingresos y gastos. El Balance ya no muestra "sin cerrar" para ese año y muestra 3605/3610.
- El traslado de 3605 a utilidades acumuladas (3705) o su distribucion se registra a mano en el año siguiente.
- Verificado en vivo (local): perdida 2026 a 3610, Estado de Resultados igual antes y despues, segundo cierre
  rechazado, anular y rehacer.

## Formulario 350 (retenciones del mes) — 2026-11-24

`WithholdingReturnUseCase` (`GET /reports/withholding-return?year&month`, `POST .../payment`; Contabilidad ->
Reportes -> "Formulario 350"): agrupa las retenciones que la empresa practico en el mes por renglon (rentas de
trabajo desde la nomina aprobada y las prestaciones, honorarios, servicios, arrendamientos, compras, otros pagos y
retencion de IVA) con su base, y el total a pagar redondeado a miles (art. 868 E.T.). La ReteICA se muestra aparte
(se declara al municipio). Es una guia para diligenciar el formulario: no incluye autorretenciones ni retenciones
asumidas.
- **Pago**: Debito 236540 (compras), 236505 (rentas de trabajo) y 236705 (IVA) por lo practicado, Credito Bancos o
  Caja por el valor redondeado, y la diferencia a ajuste al peso (5395 / 4295). Uno por mes (`sourceType
  WithholdingReturn350`), anulable desde el Libro Diario.
- Verificado en vivo (local): noviembre 2026, rentas de trabajo 2.147.000 + servicios 18.000, comprobante cuadrado.

## Bases minimas y declarante en las retenciones de compras — 2026-11-24

Antes cada retencion se practicaba sobre cualquier valor y con una sola tarifa. Ahora
(`resolve-purchase-withholding.ts`, usado por `CreatePurchaseUseCase`):

- **Base minima** por concepto (`WithholdingConcept.minBaseUvt`): por debajo no se retiene y la compra
  devuelve `skippedWithholdings` con el motivo. En la ReteIVA el minimo se mide sobre la compra antes de
  IVA. El UVT sale de los parametros legales del año (`PayrollParameter.uvt`, panel de plataforma); sin
  fila para el año se practica sin medir el minimo.
- **Declarante de renta** (`Supplier.incomeTaxDeclarant`, default true): si el proveedor no declara y el
  concepto tiene `nonDeclarantRatePercent`, se usa esa tarifa. Solo en retencion en la fuente.
- **Valores de fabrica** (Decreto 572 de 2025): compras 10 UVT 2,5 % / 3,5 %; servicios 2 UVT 4 % / 6 %;
  honorarios sin minimo 11 % / 10 %; arrendamientos 10 UVT 3,5 %; ReteIVA 15 % desde 10 UVT (compras,
  `IVA-RETE`) o 2 UVT (servicios, `IVA-RETE-SERV`, concepto nuevo). La migracion
  `20261124170000_withholding_bases_declarant` los cargo en los conceptos de fabrica de todas las empresas
  sin tocar tarifas editadas. **Ojo**: el Consejo de Estado suspendio los arts. 2-8 del decreto el 7 de mayo
  de 2026 y levanto la suspension el 2 de junio; segun fuentes secundarias (Gerencie, Siempre al Dia) rige
  otra vez desde el 1 de julio de 2026. Confirmar con el contador; por eso son datos editables
  (Contabilidad -> Retenciones), no constantes.
- `GET /withholding-concepts` devuelve tambien `uvt`: la web muestra la base minima en pesos y calcula la
  vista previa de la compra con la misma regla (`previewPurchaseWithholding`). ICA se muestra tambien en
  "por mil".
- Ventas: no cambia. Las retenciones de una venta las practica el cliente; Contapro solo las registra.
- **Agente de retencion** (2026-11-24, `Company.withholdingAgent`, Datos de la empresa): si la empresa no lo es
  (art. 368 E.T.: persona natural con menos de 30.000 UVT de patrimonio o ingresos, regimen SIMPLE), las compras no
  llevan retenciones y la respuesta lo explica en `skippedWithholdings`. Default true. No afecta la retencion de
  nomina.
- Pendiente: bases de ReteICA por municipio.

## Resumen de IVA (formulario 300) — 2026-10-24

`GET /reports/vat-summary?from=AAAA-MM-DD&to=AAAA-MM-DD[&branchId=]` (permiso `accounting.read`), pestaña
**Resumen de IVA** en Contabilidad, con selector bimestral/cuatrimestral, año y periodo.

- **Totales** (`GetVatSummaryUseCase`): salen del libro mayor de la cuenta **2408** exacta (lo mismo que el
  Balance): créditos = IVA cobrado, débitos = IVA descontable de compras/gastos y reverso por devoluciones.
  Saldo positivo = a pagar; negativo = saldo a favor. Agrupados por origen (`JournalEntry.sourceType`).
- **Ventas por tarifa** (`PrismaVatActivityReader`): como el comprobante consolida todas las tarifas en una
  sola línea de 2408, las bases se reconstruyen desde los documentos: ventas del POS de Contapro
  (`SaleItem.taxPercent`, menos devoluciones) y cierres de turno de un POS externo
  (`ExternalShiftClose.taxSummary`, guardado desde el 2026-10-24; los cierres anteriores solo cuentan en los
  totales y el reporte avisa cuántos son).
- **Impuesto al consumo** (cuenta 240810) se muestra aparte: se declara en el formulario 310, no en el 300.
- **Retenciones de IVA** (2026-11-03): las que le practicaron los clientes (débitos a `VAT_WITHHELD_FROM_US_ACCOUNT_CODE`,
  la cuenta de anticipo que usa `PostSaleJournalEntryUseCase`) **restan** del IVA a pagar: `toPay = balance - withheldFromUs`
  (renglón «retenciones por IVA que le practicaron» del 300). Las que la empresa le practicó a sus proveedores (créditos a
  `VAT_WITHHELD_BY_US_ACCOUNT_CODE`, la de `PostPurchaseJournalEntryUseCase`) se muestran aparte, informativas: se declaran
  en el formulario 350, no en el 300.
- **No incluye**: las facturas manuales (que hoy no generan comprobante contable). Es una guía para el contador, no la
  declaración.
- Verificado en vivo (local) con una compra de Cajapro con IVA 19 % y un cierre con ventas al 19 %, 5 % y
  excluidas más una devolución: IVA cobrado 19.430, descontable 19.000, saldo 430, bases por tarifa correctas.

## Estados financieros NIIF — 2026-11-03

`GET /reports/niif?asOf=AAAA-MM-DD&from=AAAA-MM-DD[&branchId=]` (permiso `accounting.read`), pestaña **Estados NIIF** en
Contabilidad → Reportes. Se sigue registrando con el PUC; esto es la **presentación** de NIIF para PYMES (Grupo 2):

- **Estado de Situación Financiera** al corte (Sección 4): activo y pasivo corriente / no corriente y patrimonio.
- **Estado de Resultados por función** del periodo (Sección 5): ingresos de actividades ordinarias, costo de ventas,
  ganancia bruta, otros ingresos, gastos de administración y de ventas, otros gastos, ganancia operacional, ingresos y
  costos financieros, ganancia antes de impuestos, impuesto de renta y ganancia del periodo.
- Mismos saldos que `getBalanceSheet` / `getIncomeStatement`. `application/niif-statements.ts` ubica cada cuenta en su
  renglón NIIF por el **prefijo PUC más largo** (ej. 11 efectivo, 1355 activos por impuestos corrientes, 15 PPE no
  corriente, 2365/2367/2368 y 24 pasivos por impuestos corrientes, 25 beneficios a los empleados, 4210 ingresos
  financieros, 5305 costos financieros, 54 impuesto de renta). Una regla solo aplica si coincide con el tipo de la
  cuenta; lo que no encaja queda «sin clasificar» y nada se pierde: los totales cuadran con el Balance General
  (verificado en la demo local: activo, pasivo, patrimonio y utilidad idénticos).
- Es una clasificación **propuesta**: corriente / no corriente depende del plazo (ej. una obligación financiera a
  más de un año o una inversión permanente son no corrientes) y lo revisa el contador. Valorizaciones (19, 38) se
  muestran marcadas porque NIIF no las reconoce.
- «Resultados acumulados sin cerrar» = ingresos − gastos aún no cerrados (como el Balance General).
- Pendiente: estado de cambios en el patrimonio, flujo de efectivo NIIF (método indirecto), comparativo con el año
  anterior y notas.

## Balance de prueba por tercero — 2026-11-10

`GET /reports/trial-balance-by-third-party?from=AAAA-MM-DD&to=AAAA-MM-DD&branchId=` (accounting.read). Incluye todas
las cuentas con saldo o movimiento, ordenadas por código. Cada una trae saldo inicial, débitos, créditos y saldo final,
y el mismo desglose por tercero, con su NIT o documento. La web lo muestra en Contabilidad → Reportes → "Balance de
prueba x tercero", con buscador por cuenta, tercero o NIT y exportación a Excel. La lógica está en
`application/trial-balance-by-third-party.ts`, una función pura con pruebas.

- **Tercero de cada línea:** se toma del documento que originó el comprobante. `PrismaThirdPartyResolver` ahora
  también reconoce `ManualInvoice` (cliente), `Commission` (vendedor) y `Expense` (beneficiario: es texto libre, sin
  NIT; mismo nombre = mismo tercero). Todas las líneas de un comprobante llevan su tercero, no solo la 1305/2205. Lo
  que no tiene tercero (consumidor final, cierres de caja, nómina global, depreciación, comprobantes manuales) se
  agrupa como "Sin tercero identificado".
- **Saldo inicial:** las cuentas de balance (activo, pasivo, patrimonio) toman todo lo anterior a `from`. Las de
  resultado (ingresos, gastos y costos) arrancan en cero el 1 de enero del año de `from`, porque el módulo no genera
  asiento de cierre anual.
- **Naturaleza:** activos y gastos/costos son débito (saldo = débitos − créditos); el resto es crédito.
- **Limitación:** los comprobantes manuales no permiten elegir tercero por línea (`JournalEntryLine.thirdPartyId`
  existe en el schema pero nadie lo llena todavía).

## Asientos de inventario y regularización de la 1435 — 2026-11-10

**Problema:** la 1435 (Inventarios) quedaba descuadrada, incluso en negativo. Solo las compras la cargaban y las
ventas la descargaban; las existencias iniciales al crear o importar productos, las entradas manuales y los ajustes
movían inventario **sin asiento**. En la demo, "Minimarket La Esquina" tenía la 1435 en −$768.659 con un inventario
real de $3,29 millones.

**Ahora** (`PostInventoryJournalEntryUseCase`, `type: "INVENTORY"`, al costo real PEPS):

| Movimiento | Asiento |
| --- | --- |
| Existencias iniciales (crear o importar producto) | Débito 1435 / Crédito 3115 Aportes sociales |
| Entrada manual (Inventario → Movimientos) | Débito 1435 / Crédito 3115 Aportes sociales |
| Ajuste a favor (sobrante) | Débito 1435 / Crédito 4295 Diversos (otros ingresos) |
| Ajuste en contra (faltante, daño) | Débito 5195 Diversos (gastos) / Crédito 1435 |
| Traslado entre sucursales | Sin asiento (misma cuenta) |

La contrapartida 3115 para mercancía que entra sin compra la eligió el usuario: es mercancía que el dueño pone en el
negocio. Si viene de un proveedor, lo correcto es registrarla por Compras.

**Regularización** (`RegularizeInventoryAccountUseCase`): compara la 1435 (con sus subcuentas) contra el inventario
valorizado de los productos activos y, si se aplica, registra un comprobante por la diferencia contra 3115. Es
idempotente: si ya cuadra, no registra nada.

- `GET /inventory-reconciliation` (accounting.read) y `POST /inventory-reconciliation/regularize` (accounting.manage).
  En la web: Contabilidad → Reportes → "Conciliación inventario (1435)".
- Para todas las empresas a la vez (producción):
  `pnpm --filter @erp/api exec tsx src/scripts/regularize-inventory-account.ts` sin parámetros solo muestra las
  diferencias; con `--apply` registra los asientos. Cada comprobante queda a nombre del usuario más antiguo de la
  empresa.
- **Combo Cajapro (2026-11-10):** la conciliación solo informa el saldo de la 1435 y rechaza regularizar cuando la
  suscripción vigente es un plan `COMBO_CAJAPRO*`: el inventario de esas empresas vive en Cajapro, y Contapro creería
  que vale 0. El script las omite.

## Corregir asiento — 2026-12-07

Pedido del usuario: que el contador pueda modificar un asiento ya contabilizado.

- **Cómo funciona.** `POST /journal-entries/:id/correct` (`accounting.manage`), en `CorrectJournalEntryUseCase`. Un
  comprobante contabilizado no se sobrescribe: en una sola transacción (`createCorrection` del repo) se crea uno nuevo,
  ya `POSTED`, con `correctsEntryId` → original, y el original queda `VOID` con `correctedByEntryId` → nuevo. El motivo
  (obligatorio) queda en la auditoría (`JOURNAL_ENTRY_CORRECTED`). Migración `20261207200000_journal_entry_corrections`.
- **Reglas.** Solo comprobantes `POSTED`; no en un mes cerrado; tiene que cambiar algo; las mismas validaciones de un
  comprobante nuevo (`CreateJournalEntryUseCase.validate`, ahora pública). Una cuenta que no acepta movimientos directos
  solo se permite si el asiento original ya la traía. Si el original ya fue corregido, avisa con qué número.
- **Asientos automáticos** (venta, compra, nómina...): el nuevo conserva tipo, sucursal, fecha y documento origen
  (`sourceType`/`sourceId`, así el tercero sigue saliendo). Se pueden cambiar cuentas y descripciones, **no el valor
  total**: eso se corrige en el documento (nota crédito), si no la contabilidad deja de cuadrar con la factura.
- **Documentos que guardan `journalEntryId`** (compras, gastos, facturas manuales...) siguen apuntando al original.
  `VoidJournalEntryUseCase` sigue la cadena (`resolveCurrentEntry`) y anula la versión vigente: cancelar una compra
  después de corregir su asiento anula el corregido (probado en vivo). `findBySource` devuelve primero el no anulado.
  La exógena clasifica las compras con las cuentas de la versión vigente.
- **Hueco cerrado de paso:** anular desde el Libro Diario ya no deja anular un comprobante de un mes cerrado
  (`enforceClosedPeriod`). Los flujos de otros módulos (cancelar compra/gasto) no se bloquean, para no quedar a medio
  cancelar.
- **Web:** Libro Diario → botón «Corregir» en cada comprobante contabilizado (`CorrectEntryCard`): abre el asiento
  lleno, muestra débitos/créditos y el total fijo si es automático, pide el motivo. En la lista sale «Corrige el #N» /
  «Corregido con el #N».
- Spec: `correct-journal-entry.use-case.spec.ts`. Probado en vivo: manual (cambiar cuentas y valores), automático de
  compra (total bloqueado, fecha conservada, reclasificar 1435 → gasto, cancelar la compra anula el corregido).

## Mas conceptos de retencion por defecto (2026-12-15)

Pedido de la contadora de TecniNacional. Ademas de compras, servicios, honorarios y arriendo de
inmuebles, cada empresa arranca con: arrendamiento de maquinaria y equipo (4 %, sin base minima),
transporte de carga (1 %, 2 UVT), transporte de pasajeros (3,5 %, 10 UVT), aseo y vigilancia (2 %,
2 UVT), temporales (1 %, 2 UVT), hoteles y restaurantes (3,5 %, 2 UVT), construccion (2 %, 10 UVT),
software (3,5 %) y combustibles (0,1 %). "Arrendamientos" pasa a llamarse "Arrendamiento de
inmuebles (local, oficina, bodega)" si la empresa no lo habia renombrado. Las empresas existentes los
reciben por la migracion de datos `20261215180000_more_withholding_concepts` (corre sola en el
`prisma migrate deploy` del despliegue, ON CONFLICT DO NOTHING). Tarifas segun Decreto 572 de 2025;
no validadas todavia con contador -- editables en Contabilidad -> Retenciones.

## Retefuente de compras por subcuenta del PUC (2026-12-15)

Antes toda la retencion en la fuente de compras iba a 236540 (la subcuenta de *compras* del PUC),
incluida la de servicios, honorarios y arriendos. Ahora cada concepto va a su subcuenta:
honorarios 236515, servicios 236525 (servicios, transporte, aseo, temporales, hoteles, construccion,
software), arrendamientos 236530 (inmuebles y maquinaria), compras 236540 (compras, combustibles),
otros conceptos creados por la empresa 236570. Una sola tabla decide la subcuenta y el renglon del
350 (`application/retefuente-accounts.ts`). Cada `PurchaseWithholding` guarda la cuenta usada
(`accountCode`, migracion `20261215190000_purchase_withholding_account`); las compras anteriores
(null) siguen tratandose como 236540, que es donde quedaron. El pago del 350 debita cada subcuenta
por lo que realmente se le acredito. Verificado en vivo: compra con servicios 6 % + transporte 1 %
-> 236525 por 49.500; 350 de diciembre con una compra vieja (236540) y la nueva (236525) -> el pago
debita las dos por su valor. Pendiente de validar con contador: construccion y software van al
renglon Servicios del 350.

## Plan de cuentas: buscador en vez de tabla completa (2026-12-15)

La pestana Plan de cuentas ya no muestra toda la tabla: sin busqueda muestra botones por clase
(1 Activo ... 7 Costos de produccion, aunque la empresa no tenga la cuenta de la clase); al escribir un
codigo ("5", "1110") lista solo esas cuentas, y una palabra busca en el nombre sin importar tildes.
Cada cuenta en una linea (codigo, nombre, estado, Activar/Desactivar, Editar); las de agrupacion como
titulos grises. Solo web. Verificado en vivo en la web local.

## Cada banco en su subcuenta contable, sin nada manual (2026-12-16)

- `BankAccount.ledgerAccountId`: al crear un banco en Bancos se le crea su subcuenta 1110xx (111005, 111010... de 5 en 5)
  o se usa una 1110xx existente libre; los bancos viejos se amarran con "Amarrar a subcuenta"
  (`POST /bank-accounts/:id/ledger-account`). `BankLedgerAccounts` (application/bank-ledger-accounts.ts).
- Banco principal (`ChartOfAccounts.isDefaultPosting`, `POST /bank-accounts/:id/primary`): `resolvePostingAccount`
  ahora desciende por la hija marcada cuando hay varias, asi que TODO lo automatico que no elige banco (ventas con
  tarjeta, pago del 350, comisiones, notas, devoluciones) cae en la subcuenta del principal y ya no en 1110.
  Si 1110 tiene varias subcuentas y ninguna es principal, se marca la de codigo mas bajo.
- Cobros (cuentas por cobrar), abonos a proveedores y gastos aceptan `bankAccountId`: el comprobante usa la
  subcuenta de ese banco. En la web aparece el selector de banco cuando el medio no es efectivo y hay 2+ bancos.
- Formulario "Nueva cuenta" con titulos; al escribir el codigo elige sola la cuenta madre y el tipo.
- Migracion `20261216120000_bank_ledger_accounts`. Verificado en vivo: abono por Davivienda -> 111010, cobro sin
  banco -> principal 111005, gasto tras cambiar principal -> 111015.
- Pendiente: el pago del 350 y las comisiones usan el banco principal (sin selector propio).

## Importar la contabilidad historica desde Siigo (2026-12-17)

`POST /journal-entries/import-siigo` (accounting.manage), `ImportSiigoEntriesUseCase`. Web: Contabilidad > Plan de
cuentas > "Importar de Siigo" (`SiigoImportCard`, `lib/siigo-import.ts`).

- **Archivos:** de Siigo Nube, Reportes > Contables > "Movimiento auxiliar por cuenta contable en Excel", uno por ano
  con "Incluye cierre". Opcional un Excel de plan de cuentas (codigo y nombre) para el nombre de los grupos. La web lee
  todo en el navegador, agrupa las lineas por comprobante (ej. FC-1-305) y manda lotes de 200.
- **Cuentas:** las que falten (auxiliares, sus grupos y la clase, ej. la 7 que el PUC precargado no trae) se crean con
  el importador de plan de cuentas antes de los comprobantes. Solo se mandan las que no existen: no renombra nada.
- **Comprobantes:** tipo `SIIGO`, `sourceType = "SiigoImport"`, `sourceId` = numero de Siigo; contabilizados de una vez.
  Importar dos veces no duplica. Mismas reglas que un comprobante manual (periodo abierto, partida doble, cuenta
  activa) salvo "solo auxiliares". Lineas en cero se omiten; el centavo de redondeo se ajusta en la linea mayor.
  La fecha se guarda a mediodia UTC para que caiga el mismo dia en cualquier reporte.
- **Tercero por linea:** `JournalEntryLine.thirdPartyType/thirdPartyId` (antes sin uso) = `Customer`/`Supplier`/
  `Employee`. Empleado si el documento coincide; si no, cliente o proveedor segun el comprobante (FV/RC cliente,
  FC/RP/DS proveedor, CC por cuenta: 1305/41/2805 cliente). Los que no existen se crean con documento y nombre.
  El NIT de la propia empresa queda sin tercero. `thirdPartyKeyOf` hace que el balance por tercero y el balance
  general use el tercero de la linea antes que el del documento origen.
- **"Importar hasta"**: para no duplicar lo que ya se registro en Contapro.
- **Verificado en vivo** (demo local, datos reales de TecniNacional 2020-2026, 917 comprobantes, 2.507 lineas):
  saldo de cada cuenta al cierre de cada ano identico a Siigo; movimientos por tercero y cuenta de 2025 (410) y
  2026 (294) identicos; segunda importacion = 0 nuevos. Datos de prueba borrados despues.
- **Limitacion:** Siigo no cierra los anos (las cuentas de resultado se acumulan) y la importacion lo respeta; el
  cierre anual queda para el contador con el cierre anual de Contapro. El reporte "auxiliar por tercero" de Siigo
  trae saldos iniciales por tercero que no salen de sus propios movimientos (~50 casos en 2026): en Contapro los
  saldos por tercero salen de los movimientos, por eso pueden diferir de ese reporte puntual de Siigo.

## Libros oficiales (2026-12-18)

`GET /reports/official-books?book=mayor|diario|inventarios|patrimonio&from&to&level=0|1|2|4|6` (`accounting.read`),
pantalla `/reports/official-books` en la web (enlazada desde Reportes), como los libros oficiales de Siigo:

- **Libro Mayor y Balances**: saldo anterior, débitos, créditos y nuevo saldo de cada cuenta en el periodo.
- **Libro Diario**: débitos y créditos de cada cuenta resumidos por día (el diario comprobante por comprobante sigue
  en Contabilidad → Libro diario).
- **Libro de Inventarios y Balances**: activo, pasivo y patrimonio a la fecha de corte, más el resultado del año;
  avisa si no cuadra.
- **Estado de cambios en el patrimonio**: saldo inicial, aumentos (créditos), disminuciones (débitos) y saldo final de
  las cuentas de patrimonio, más el resultado del periodo (sin sumarlo dos veces si el cierre anual ya lo trasladó).

Funciones puras en `application/official-books.ts` (reusan `buildTrialBalanceByThirdParty` para los saldos
iniciales: cuentas de resultado arrancan el 1 de enero). Nivel 0 = auxiliar (la cuenta tal como se movió); los
niveles 1/2/4/6 agrupan por los primeros dígitos del código PUC. La web descarga Excel e imprime con encabezado de
razón social y NIT. **Limitaciones:** no numera folios ni guarda el libro "registrado"; el diario no reemplaza el
detalle por comprobante.

## Traslados entre caja y bancos (2026-12-18)

`POST /transfers` (`accounting.manage`) y `GET /transfers` (`accounting.read`), pestaña Cajas y bancos → Traslados.
`RegisterTransferUseCase`: origen y destino son un banco del módulo Bancos (su subcuenta 1110xx) o una caja (subcuenta
1105xx; sin id, Caja general). Crea el comprobante TRANSFER ya publicado (débito destino, crédito origen,
`sourceType` Transfer) y en cada banco involucrado un `BankTransaction` (DEBIT en el origen, CREDIT en el destino) para
conciliar contra el extracto. Audita `FUNDS_TRANSFERRED`. Para anular un traslado se anula su comprobante; los
movimientos de banco se quitan aparte (no hay reverso automático todavía).

## Ajuste de cartera (2026-12-18)

`PostReceivableAdjustmentJournalEntryUseCase` (lo usa collections): débito a la cuenta del motivo, crédito 1305
Clientes. Motivos y cuentas por defecto (no validadas con contador): descuento por pronto pago 530535, diferencia
menor/ajuste al peso 539595, castigo de cartera 519910; se crean bajo 5305/5395/5199 la primera vez. Acepta otra
cuenta (`accountId`, ej. 1399 si se lleva provisión de cartera) desde la API; la web todavía no la ofrece.

## Balance General: utilidad de cada año aunque no haya cierre (2026-12-17)

`BalanceSheet.currentYearIncome` (del 1 de enero del año del corte, hora Colombia, hasta el corte) y
`priorYearsIncome` (lo que quedo sin cierre anual de años anteriores, ej. la historia de Siigo, que nunca cerro);
`netIncome` sigue siendo la suma. La web y el estado de situacion NIIF muestran "Utilidad del ejercicio" y
"Resultados de años anteriores sin cerrar" por separado. Pedido de la contadora de TecniNacional: cada año debe
mostrar sus propios ingresos aunque los años anteriores no esten cerrados.

## Saldos iniciales de cada año sin cierre anual (2026-12-21)

`buildTrialBalanceByThirdParty` (base del Libro Mayor y Balances, Inventarios y Balances, Cambios en el patrimonio y
el Balance de prueba por tercero) agrega una fila calculada **"37 Resultados de ejercicios anteriores (sin cierre)"**
(`PRIOR_YEARS_RESULT_CODE`, `accountId` "prior-years-result", no existe en el plan de cuentas): su saldo inicial es
ingresos menos gastos y costos de los años anteriores al del periodo que no tienen comprobante de cierre. Así, al
pedir cualquier año (ej. 2024), el saldo anterior de cada cuenta cuadra débitos con créditos sin que el contador sume
o reste a mano, y sin hacer comprobantes ni tocar la historia importada de Siigo. Con el cierre anual hecho, la fila
desaparece sola. Pedido de la contadora de TecniNacional. Verificado contra la copia local de la contabilidad de
Siigo: saldo anterior 2026 cuadrado, fila 37 = utilidad 2025 (296.232.444).

## Tercero por linea en el comprobante manual (2026-12-21)

`journalEntryLineSchema` acepta `thirdPartyType` ("Customer" | "Supplier" | "Employee") + `thirdPartyId` opcionales
(los dos o ninguno), como la columna «Tercero» del comprobante contable de Siigo. Se guardan en las columnas que ya
usaban los comprobantes importados de Siigo, asi que salen en el Balance de prueba por tercero sin cambios en los
informes. La pantalla (Contabilidad → Comprobantes) muestra ademas #, totales debito/credito y la diferencia, y los
tipos de comprobante en palabras.
