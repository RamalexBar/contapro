# Modulo: Nomina Colombia

Estado: **funcional** (motor de liquidacion real). Ver `docs/ALCANCE.md` para el estado general.

> **Valores 2026 oficiales** (verificados 2026-11-23, cargados por la migracion
> `20261123120000_payroll_legal_2026` y por el seed): salario minimo $1.750.905, auxilio de
> transporte $249.095 (Decretos 1469 y 1470 de 2025, ratificados por el Decreto 0159 de 2026), UVT
> $52.374 (Resolucion DIAN 000238 de 2025). Cada año nuevo hay que crear su fila de parametros.

## Nomina quincenal

En Colombia se paga normalmente el 15 y el ultimo dia del mes. Al crear el periodo se elige "1a quincena"
(1-15), "2a quincena" (16 al ultimo dia: 28, 29, 30 o 31) o "Mes completo", y las fechas se llenan solas.
Los dias se cuentan en año comercial (`days360`): cada quincena vale 15 dias y cada mes 30 (tambien
febrero). Pueden existir dos periodos BIWEEKLY en el mismo mes (`startDate` en la llave unica). La
retencion de una quincena se calcula sobre el equivalente mensual y se toma la mitad. El desprendible
lleva el nombre del empleado, el periodo ("Segunda quincena de septiembre de 2026"), las fechas desde y
hasta y la fecha de pago.

## Reglas legales que aplica el motor (ajuste 2026-11-23)

| Regla | Norma | Donde |
|---|---|---|
| IBC de salud/pension/ARL/FSP entre 1 y 25 SMMLV (proporcional a los dias) | Ley 100/1993 art. 18, Ley 797/2003 art. 5 | `payroll-calculator.ts` |
| Fondo de Solidaridad Pensional 1% desde 4 SMMLV, hasta 2% desde 20 SMMLV | Ley 100/1993 art. 27, Ley 797/2003 art. 8 | `solidarityFundPercent` |
| Retencion en la fuente por salarios, procedimiento 1: aportes como no gravados, renta exenta 25% (tope 790 UVT/año), tope conjunto 40% / 1.340 UVT, tabla art. 383, redondeo a miles | E.T. arts. 206-10, 336, 383, 385, 868 | `salaryWithholdingTax` |
| Exoneracion de salud empleador, SENA e ICBF por trabajadores de menos de 10 SMMLV (lo marca la empresa en Nomina -> Configuracion; por defecto NO) | E.T. art. 114-1 | `PayrollCompanyOptions`, `Company.payrollExemptArt1141` |
| Parafiscales (caja, ICBF, SENA) sobre la nomina de salarios, sin tope de 25 SMMLV | Ley 21/1982 | `payroll-calculator.ts` |
| Cesantias y prima sobre salario + auxilio de transporte; vacaciones solo salario | Ley 1/1963 art. 7 | `benefitsBase` |
| Intereses de cesantias: provision del 12% de las cesantias del mes | Ley 52/1975 | `severanceInterest` |
| Trabajo nocturno desde las 7 p. m. a partir del 2025-12-25 (antes 9 p. m.) | Ley 2466/2025 | `NIGHT_FROM_7PM_SINCE` |
| Recargo dominical/festivo 80% (jul 2025), 90% (jul 2026), 100% (jul 2027) sobre toda hora de domingo/festivo (tambien las extra); se usa el mayor entre esto y el parametro | Ley 2466/2025 | `legalSundaySurchargePercent` |
| Jornada de 44 h (jul 2025) y 42 h (15 jul 2026): divisor 220 / 210; se usa el menor entre esto y el parametro | Ley 2101/2021 | `legalMonthlyHoursDivisor` |

Contabilidad: la retencion en la fuente va a su propia cuenta **236505** (se declara en el
formulario 350); salud, pension, FSP y libranzas siguen en 2370. Nomina electronica DIAN: el FSP sale
como `FondoSP` y la retencion en `RetencionFuente` (antes iba siempre en 0).

**Agregado el mismo dia (segunda pasada):**
- Parametros legales SOLO desde el panel de plataforma (`/admin/payroll-parameters`, pagina "Nomina" del
  panel). Antes `POST /payroll-parameters` lo podia usar el administrador o contador de cualquier
  empresa y los valores aplicaban a todas; ahora las empresas solo los leen (`payroll.read`).
- Retencion con soportes del trabajador (Empleados -> Editar): dependientes (10%, tope 32 UVT), intereses
  de vivienda (tope 100 UVT), medicina prepagada (tope 16 UVT), aportes voluntarios/AFC (30% y 3.800
  UVT/año), todo dentro del tope conjunto 40% / 1.340 UVT.
- Salario integral (`Employee.salaryType = INTEGRAL`): minimo 13 SMMLV (se valida al calcular),
  aportes y parafiscales sobre el 70%, sin auxilio, cesantias, intereses ni prima.
- Horas trabajadas clasificadas minuto a minuto: una marcacion que cruza las 7 p. m. se divide en
  diurna y nocturna; las marcaciones del mismo dia se suman antes de contar extras; la hora extra en
  domingo/festivo lleva tambien el recargo dominical.

## Novedades: incapacidades, licencias, vacaciones y dias sin pago (2026-11-24)

Antes la nomina pagaba el mes completo aunque el trabajador estuviera incapacitado, en licencia o de
vacaciones: los registros de Horarios/Vacaciones no llegaban al calculo. Ahora `CalculatePayrollUseCase`
lee las novedades APROBADAS que se cruzan con el periodo (`PrismaPayrollNoveltyReader`) y
`computeNovelties` (`application/payroll-novelties.ts`) reparte los dias:

| Novedad (origen) | Concepto | Quien paga | Valor por dia | Norma |
|---|---|---|---|---|
| Incapacidad GENERAL (`SickLeave`) | `SICK_LEAVE_EMPLOYER` dias 1-2, `SICK_LEAVE_EPS` desde el 3 | Empleador / EPS | 2/3 del salario hasta el dia 90, 1/2 desde el 91, nunca menos del minimo diario | Art. 227 CST, Decreto 2943/2013, C-543/2007 |
| Incapacidad LABOR_ARL | `WORK_INJURY_ARL` desde el dia siguiente al accidente (ese dia es salario) | ARL | 100 % | Ley 776/2002 |
| Maternidad (`SickLeave` MATERNITY o licencia MATERNITY) | `MATERNITY_LEAVE` | EPS | 100 % | Ley 1822/2017 |
| Paternidad (licencia PATERNITY) | `PATERNITY_LEAVE` | EPS | 100 % | Ley 2114/2021 |
| Vacaciones aprobadas (`Vacation`) | `VACATION_PAY` por dia habil; domingos y festivos siguen como `SALARY` | Empleador, contra la provision | 100 % | Art. 186 CST |
| Licencia no remunerada / ausencia injustificada | `UNPAID_LEAVE` (valor 0) | — | 0 | Arts. 51 y 53 CST |

- El dia k de una incapacidad se cuenta desde su inicio real (puede venir del periodo anterior). Mes
  comercial: el 31 no cuenta y el ultimo dia de febrero cuenta hasta completar 30. Si dos novedades
  caen el mismo dia gana maternidad > paternidad > laboral > comun > vacaciones > sin pago.
- Las licencias remuneradas (luto, calamidad, permisos pagos) se pagan como dias trabajados; las
  ausencias justificadas no descuentan.
- **Auxilio de transporte** solo por los dias trabajados. **ARL** solo sobre los dias trabajados.
  **Salud, pension y FSP** sobre todo lo devengado (incluidas incapacidades y licencias), minimo el
  salario minimo de los dias remunerados. **Parafiscales** (caja, ICBF, SENA) sobre salario y vacaciones,
  no sobre incapacidades ni licencias. **Retencion**: incapacidades y licencias son rentas exentas (art.
  206 num. 1 y 2 E.T.). **Prestaciones**: los dias de incapacidad, licencia y vacaciones cuentan con el
  salario completo; los no remunerados no (suspenden el contrato).
- Dias no remunerados: el empleador sigue cotizando su 12 % de pension sobre el salario de esos dias
  (novedad SLN). **A verificar con el contador**: hay quien tambien liquida el 4 % del trabajador.
- **Contabilidad**: lo que paga la EPS/ARL (`SICK_LEAVE_EPS`, `WORK_INJURY_ARL`, licencias) va a la cuenta
  por cobrar **138095** "Incapacidades y licencias por cobrar a EPS/ARL", no al gasto; las vacaciones
  disfrutadas debitan la provision **2610**. La liquidacion de contrato resta lo ya pagado como
  `VACATION_PAY` de lo provisionado de vacaciones.
- **Vacaciones**: los dias habiles (lunes a sabado sin festivos) se calculan solos al solicitarlas o al
  aprobarlas con otras fechas, si no se escriben (`vacationBusinessDaysBetween`).
- Desprendible: "Dias del periodo / Dias trabajados", linea de novedades y cada concepto con su nombre.
  Nomina -> detalle muestra una columna "Novedades".
- Simplificaciones: la incapacidad se liquida sobre el salario basico (con salario variable la ley pide
  el IBC del mes anterior); las prorrogas de una incapacidad registradas como otra incapacidad vuelven a
  contar desde el dia 1; no se descuenta el dominical por ausencia injustificada (art. 173 CST). La
  nomina electronica (camino directo) todavia no incluye estos conceptos; por Factus esta pendiente.

## Nomina electronica (2026-11-24)

Mensual, un documento por empleado: se emite sola al aprobar la nomina que completa el mes (las dos
quincenas sumadas), o con el boton **Emitir nomina electronica** de una nomina aprobada (reintenta lo que
fallo). Con Factus sale por su API (sin verificar todavia: la cuenta de pruebas no tiene nomina
habilitada); exige el codigo DANE de la empresa en Datos de la empresa. Ver
`electronic-invoicing/README.md` punto 17.

## Pago de prestaciones sociales (Nomina -> Prestaciones sociales)

La nomina mensual solo PROVISIONA cesantias, intereses, prima y vacaciones. Su pago se hace aqui
(`benefit-settlement-calculator.ts`, `SettleBenefitsUseCase`, tabla `BenefitSettlement`):

| Operacion | Que calcula | Contabilidad |
|---|---|---|
| Prima de servicios (semestre 1 o 2) | (salario + auxilio + promedio de extras/recargos) x dias del semestre / 360 (art. 306 CST) | Dr 2610 (provision) / Cr 2505 |
| Consolidacion anual de cesantias | Cesantias (art. 249) al fondo + intereses 12% (Ley 52/1975) al trabajador | Dr 2610 / Cr 2510 (fondo) y 2505 |
| Liquidacion de contrato (al dar de baja) | Cesantias e intereses del año, prima del semestre (si no se pago), vacaciones pendientes (15 dias habiles por año menos las tomadas, art. 189) e indemnizacion art. 64 si es despido sin justa causa (indefinido: 30 dias + 20 por año adicional, o 20 + 15 si gana 10 SMMLV o mas; fijo: salarios hasta el fin pactado) | Dr 2610 / Cr 2505; indemnizacion Dr 510560 |

- Siempre hay vista previa; al confirmar se guarda una fila por empleado (unique por empleado,
  tipo y periodo: no se paga dos veces) y un solo comprobante para el lote.
- Se usa TODO lo provisionado del concepto en el periodo (nominas aprobadas que empiezan en el
  periodo): si se paga mas, la diferencia es gasto (510530/510533/510536/510539); si se provisiono
  de mas, se recupera con credito a 5108.
- Retencion: prima, vacaciones y la parte gravada de cesantias/intereses (art. 206 num. 4 segun el
  salario en UVT) por procedimiento 1 sobre el pago solo; indemnizacion 20% si gana mas de 10 SMMLV
  (art. 401-3). Va a 236505.
- PDF para firmar (`GET /benefit-settlements/:id/pdf`).
- Simplificaciones: la base es el salario ACTUAL (si cambio en los ultimos 3 meses, el art. 253 pide
  el promedio del año: revisar); no descuenta licencias no remuneradas; las vacaciones se compensan
  con el salario ordinario sin promedio de recargos; no calcula la indemnizacion moratoria (art. 65)
  ni la sancion por no consignar cesantias a tiempo.

**Piso del salario** (2026-11-27, `application/salary-floor.ts`): calcular la nomina falla, nombrando a los empleados, si
un salario ordinario es menor al minimo (art. 145 CST) o uno integral menor a 13 SMMLV (art. 132). Los aprendices
(LEARNING) quedan por fuera. Como no hay tiempo parcial, un salario menor al minimo no se puede liquidar.

**Tiempo parcial** (2026-11-27, `Employee.weeklyHours`, Empleados): horas pactadas por semana; vacio = jornada completa.
- Piso del salario proporcional: SMMLV x horas / jornada maxima legal (42 h desde jul-2026, sale de `legalMonthlyHoursDivisor` / 5).
- Valor de la hora (recargos y extras) = salario / (horas x 5), no salario / 210.
- Salud, pension y ARL siguen cotizando sobre minimo 1 SMMLV (regla general, art. 18 Ley 100); caja, ICBF y SENA sobre
  el salario real. **No** se implemento la cotizacion por semanas del Decreto 2616 de 2013 (opcional para el empleador).
- Auxilio de transporte completo por los dias del mes en que esta vinculado (no proporcional a las horas).
- Para el contador: confirmar quien asume la diferencia entre el salario y 1 SMMLV en salud y pension (hoy cada parte
  paga su porcentaje sobre 1 SMMLV), el auxilio de transporte completo, y que las horas extra de un trabajador de tiempo
  parcial se siguen contando despues de 8 horas diarias (no despues de su jornada pactada).

**Bonificaciones no salariales** (2026-11-27, `PayrollBonus`, Nomina → Bonificaciones no salariales; `POST/GET
/payroll-bonuses`, `POST /payroll-bonuses/:id/cancel`, permiso `payroll.calculate`): pago ocasional por empleado con fecha;
entra en la nomina cuyo periodo la contiene como item `NON_SALARY_BONUS`.
- Suma al devengado, al neto y a la base de retencion en la fuente (es ingreso laboral).
- No suma a cesantias, intereses, prima, vacaciones, caja, ICBF ni SENA (art. 128 CST).
- Solo el excedente sobre el 40% del total devengado (sin auxilio de transporte) suma al IBC de salud, pension y ARL
  (art. 30 Ley 1393 de 2010); queda en `summary.nonSalaryExcess`.
- Nomina electronica por Factus: `accruals.boni` con `accrual_type_code: "2"` ("Bonificacion no salarial" en sus tablas).
  El XML DIAN directo no la incluye. Exogena 2276 y certificado 220: "otros pagos".
- La fecha debe estar dentro del contrato; no se puede registrar ni cancelar en una nomina ya aprobada o pagada.
- Que sea no salarial depende de que este pactado asi en el contrato (art. 128): Contapro no lo verifica.

**Comisiones de vendedores empleados** (2026-11-27, `domain/payroll-commission.reader.ts`): si el vendedor de una
liquidacion de Comisiones esta vinculado a un empleado (`Employee.userId`), su comision del mes entra en la nomina como
item `COMMISSION`: es salario (art. 127 CST), asi que suma al IBC, parafiscales, prestaciones y retencion. Nomina
mensual: entra en la del mes; quincenal: en la segunda quincena. Al aprobar se verifica que las comisiones no hayan
cambiado desde el calculo (si no, pide recalcular) y quedan PAID con `CommissionSettlement.payrollId` (su gasto va en
el comprobante de la nomina). El pago por aparte en Comisiones (`POST /commissions/settlements/:id/pay`) queda
bloqueado para empleados; sigue para vendedores que no son empleados. Factus: `accruals.comi`. Exogena 2276: salarios.

**Lo que NO calcula todavia** (para revisar con el contador):
- Deduccion adicional de 72 UVT por dependiente (Ley 2277 de 2022) y procedimiento 2 de retencion.
- Aprendices SENA (contrato de aprendizaje, cambiado por la Ley 2466 de 2025): no se liquidan aparte.
- Contratos de medio tiempo con IBC inferior al minimo (el IBC se sube siempre a 1 SMMLV).
- Jornadas pactadas distintas de 8 h diarias: lo que pase de 8 h en un dia se trata como extra.
- Topes legales de embargabilidad (ver "Deducciones recurrentes").

## Modelos (`packages/database/prisma/schema/payroll.prisma`)

`PayrollParameter` es una tabla **global** (sin `companyId`): la legislacion laboral colombiana es
la misma para todas las empresas del SaaS, asi que una fila nueva por año la ven todas las
empresas — no hace falta tocar codigo para actualizar la legislacion de un año nuevo.

## Endpoints

- `POST /payroll-parameters`, `GET /payroll-parameters` — permiso `payroll.parameter.manage`
  (Administrador/Propietario/Contador).
- `POST /payrolls` — crea un periodo `DRAFT` (`year`, `month`, `periodType`, `startDate`,
  `endDate`, `branchId?`). Permiso `payroll.create`.
- `GET /payrolls`, `GET /payrolls/:id` — listar / detalle con `PayrollDetail` + `PayrollItem` +
  `PayslipDocument` por empleado. Permiso `payroll.read`.
- `POST /payrolls/:id/calculate` — corre el motor de liquidacion (desde `DRAFT` o para
  recalcular desde `CALCULATED`), deja el periodo en `CALCULATED`. Permiso `payroll.calculate`.
- `POST /payrolls/:id/approve` — `CALCULATED` -> `APPROVED`. Permiso `payroll.approve`.
- `POST /payrolls/:id/pay` — `APPROVED` -> `PAID`. Permiso `payroll.pay`.
- `GET /payslips/:id` — desprendible individual (JSON, ver mas abajo). Permiso `payroll.read`.
- `GET /payslips/:id/pdf` — el mismo desprendible en PDF (ver "PDF del desprendible" mas abajo).
  Permiso `payroll.read`.
- `POST /payroll-deductions`, `GET /payroll-deductions`, `POST /payroll-deductions/:id/cancel` —
  libranzas/embargos recurrentes (ver "Deducciones recurrentes" mas abajo). Permiso
  `payroll.deduction.manage` (crear/cancelar) / `payroll.read` (listar).

## Motor de liquidacion (`application/payroll-calculator.ts` + `calculate-payroll.use-case.ts`)

Por cada `Employee` activo en la sucursal/periodo (`IEmployeeRepository.listActiveForPeriod`):

1. **Prorrateo**: mes comercial de 30 dias, prorrateado por `hireDate`/`terminationDate` si caen
   dentro del periodo (`daysWorkedInPeriod`).
2. **Devengados**: `SALARY` (prorateado), `TRANSPORT_ALLOWANCE` (solo si `baseSalary <= 2 x
   minimumWage`), y horas extra/recargos derivados de `TimeEntry` (`OVERTIME_DAY`,
   `OVERTIME_NIGHT`, `NIGHT_SURCHARGE`, `SUNDAY_SURCHARGE` — este ultimo aplica a domingo Y a
   festivo colombiano, ver `@erp/shared-utils/colombian-holidays.ts`) — ver las limitaciones de
   clasificacion de horas en `modules/timetracking/README.md`.
3. **Deducciones** (`HEALTH_EMPLOYEE`, `PENSION_EMPLOYEE`) sobre la base salarial (sin auxilio de
   transporte, que no es constitutivo de salario).
4. **Aportes patronales** (`HEALTH_EMPLOYER`, `PENSION_EMPLOYER`, `ARL` segun
   `Employee.arlRiskLevel`, `CCF`, `ICBF`, `SENA`) y **provisiones** (`SEVERANCE`,
   `SEVERANCE_INTEREST`, `SERVICE_BONUS`, `VACATION`) — no afectan `netPay`, solo
   `employerCostTotal`. Cesantias y prima se calculan sobre salario **+ auxilio de transporte**
   (Ley 1 de 1963, art. 7); vacaciones y aportes solo sobre la base salarial (corregido
   2026-11-23: antes cesantias y prima tampoco incluian el auxilio).
5. Persiste `PayrollDetail` + `PayrollItem[]` + `PayslipDocument` (JSON resumen) en una sola
   transaccion Prisma (`PrismaPayrollRepository.saveCalculationResults`), borrando el detalle
   previo si es un recalculo.

`PayslipDocument`/`TimeEntry` no tienen `companyId` en el modelo Prisma; el aislamiento
multi-tenant de esas consultas se hace a mano via la relacion (`payrollDetail.payroll.companyId` /
`employee.companyId`) en los repositorios de infraestructura — ver comentarios en
`prisma-payroll.repository.ts` y `prisma-timetracking.repository.ts`.

## PDF del desprendible (iteracion 14)

`GET /payslips/:id/pdf` genera el PDF del desprendible de pago (documento interno para el
empleado) al vuelo desde `PayslipDocument.summaryJson` + `Employee` + `Company` — no se persiste
en storage (`PayslipDocument.fileUrl` sigue sin usarse, mismo patron que el RIDE de facturacion
electronica: se regenera en cada request en vez de cachearse). Ver
`application/payslip-data-mapper.ts` y `infrastructure/pdfkit-payslip-renderer.ts`.

**No confundir con el RIDE de nomina electronica DIAN** (`GET
/electronic-invoicing/payroll-details/:payrollDetailId/pdf`, ver
`modules/electronic-invoicing/README.md`): ese es el comprobante fiscal ante la DIAN (requiere que
la nomina se haya enviado electronicamente), este es el comprobante que recibe el empleado y
existe para cualquier periodo calculado, sin depender de facturacion electronica.

## Deducciones recurrentes: libranzas y embargos (iteracion 19)

`PayrollDeduction` (`domain/payroll-deduction.repository.ts`,
`infrastructure/prisma-payroll-deduction.repository.ts`) registra una deduccion recurrente por
empleado (`type`: `LOAN_DEDUCTION` libranza o `GARNISHMENT` embargo) con una cuota fija
(`amountPerPeriod`) que se aplica automaticamente en **cada** periodo mientras este `ACTIVE`.
`totalAmount`/`remainingBalance` son opcionales: si se dan, la deduccion se agota sola (pasa a
`COMPLETED` cuando el saldo llega a 0); si no, es indefinida hasta que alguien la cancele con
`POST /payroll-deductions/:id/cancel` (tipico de un embargo sin monto total conocido de antemano).

**Importante — esto NO calcula ningun tope legal de embargabilidad.** `amountPerPeriod` es la
cuota ya definida externamente (el credito o el auto judicial); el sistema no conoce ni aplica las
reglas del CST sobre que porcentaje del salario es embargable. Lo unico que hace
`payroll-calculator.ts` es una **salvaguarda de integridad de datos**: si la suma de deducciones
adicionales activas superaria el `netPay` del periodo (antes de estas deducciones), se recortan en
orden hasta que `netPay` llegue a 0 (nunca negativo) — no es un limite legal, es solo para que la
liquidacion no produzca un pago neto negativo.

Igual que con la nomina electronica, la aplicacion real de una deduccion (decrementar
`remainingBalance`, marcar `COMPLETED` al llegar a 0) ocurre en **aprobar** (`approve-payroll.use-
case.ts`), no en calcular: calcular es idempotente/re-ejecutable (recalcular una nomina `CALCULATED`
vuelve a mostrar la cuota completa sin gastar saldo), aprobar es el punto sin retorno donde ya se
generaron los asientos contables y (si aplica) la nomina electronica DIAN.

Las lineas de `LOAN_DEDUCTION`/`GARNISHMENT` aplicadas aparecen tambien en el desprendible en PDF
del empleado (`summaryJson.deducciones.adicionales`, ver `payslip-data-mapper.ts`).

## Que sigue sin implementar

1. **Reportes** mensual/anual consolidados.

(La integracion contable al aprobar una nomina, item pendiente historicamente en esta lista, ya
esta implementada — ver `approve-payroll.use-case.ts` y `modules/accounting`.)

## Nomina ya pagada (meses atrasados de nomina electronica) — 2026-12-14

Pedido del usuario para TecniNacional: tenia la nomina electronica sin transmitir desde julio de 2026. Lo que
se reporta a la DIAN tiene que ser exactamente lo que se pago, asi que no se vuelve a liquidar: se digita.

- **API:** `POST /payrolls/paid-entry` (`payroll.approve`), `RegisterPaidPayrollUseCase`. Recibe mes, año, si se
  contabiliza y una fila por empleado (`PaidPayrollRow` en `application/paid-payroll-entry.ts`: dias, salario,
  auxilio, horas extra/recargos con horas y valor, comisiones, bonificacion no salarial, vacaciones, incapacidad,
  prima, cesantias e intereses pagados, salud, pension, FSP, retencion, libranzas, otros descuentos y, opcional, el
  neto pagado para cuadrar).
- `buildPaidPayrollResult` convierte la fila en los mismos items que produce `payroll-calculator.ts`, con el resumen
  del desprendible. La hora ordinaria (para el % de extras y recargos que pide Factus) sale del salario del empleado y
  el divisor legal del mes. Valida todo antes de guardar: si una fila esta mal no queda nada a medias.
- Guarda un periodo `MONTHLY` con `entryMode = PAID_ENTRY` (migracion `20261214150000_payroll_entry_mode`), lo deja
  `APPROVED` y llama `IssueElectronicPayrollUseCase.issueMonth`: la nomina electronica sale con el flujo de siempre
  (Factus). No deja registrar un mes que ya tenga nomina en Contapro ni meses futuros.
- **Contabilidad opcional** (`postAccounting`, por defecto no): si ese mes se contabilizo en otro programa,
  quedaria doble. Los aportes patronales no se digitan (la nomina electronica no los lleva), asi que el asiento solo
  tiene la parte del empleado.
- **Web:** Nomina → "Nomina ya pagada (meses atrasados)" (`PaidPayrollCard`): mes, plantilla de Excel con los
  empleados de ese mes ya listados (cedula y nombre), subir el Excel lleno (lee por cedula, numeros a la colombiana)
  o escribir los valores por empleado; muestra devengado/deducciones/neto y avisa si el neto no cuadra; pide
  confirmar antes de enviar a la DIAN. En la lista de nominas sale "Ya pagada (digitada)".
- **Limitacion:** una nomina ya pagada no se edita ni se borra. Si la DIAN la rechaza, se corrige el dato del
  empleado y se usa "Emitir nomina electronica"; si se acepto con un valor errado, va por nota de ajuste.
- Specs: `paid-payroll-entry.spec.ts` (incluye el payload de Factus que sale de lo digitado) y
  `register-paid-payroll.use-case.spec.ts`. Probado en vivo contra la base local (demo, envio directo): validaciones,
  2 empleados, asiento contable y desprendible PDF.

## Lo que tenia Siigo y nos faltaba (2026-12-16)

- **Editar (reabrir) nomina aprobada** (`POST /payrolls/:id/reopen`, `ReopenPayrollUseCase`): deshace la aprobacion --
  devuelve a cada libranza/embargo lo descontado, anula el comprobante contable (respeta periodo cerrado), devuelve
  las comisiones a "por pagar" y deja la nomina en CALCULATED para corregir y recalcular. No se permite si ya esta
  PAID ni si hay nomina electronica del mes (esa correccion es con nota de ajuste). Verificado en vivo: comprobante
  anulado al reabrir y uno nuevo al volver a aprobar.
- **Desprendibles por correo** (`POST /payrolls/:id/payslips/email`, `SendPayslipsEmailUseCase`): un correo por
  empleado con su PDF, por el mismo Resend de las facturas; responde enviados / sin correo / fallidos.
- **Archivo para el banco** (web, `features/payroll/lib/payroll-bank-file.ts`): Excel con tipo y numero de documento,
  nombre, banco, cuenta, neto, correo y referencia. Es generico (cada banco tiene su formato propio); avisa los
  empleados sin cuenta registrada. Falta: tipo de cuenta (ahorros/corriente) no existe en Empleado.
- **Correo opcional por empleado al enviar** (2026-12-16): el boton abre una lista con cada empleado y su correo
  (precargado del empleado, editable); el que quede en blanco no se le envia. `POST /payrolls/:id/payslips/email` con
  `{ recipients: [{ employeeId, email }] }`; sin lista usa el correo guardado. Verificado en vivo (sin clave de Resend).

## Liquidar nomina como en Siigo (2026-12-22)

Pantalla web `/payroll/:id/liquidar`, que se abre al crear una nomina (se calcula sola) o con «Liquidar» en Mis
nominas. Muestra una fila por empleado con salario, dias, extras y recargos, novedades, devengado, deducciones y neto,
mas los totales de la nomina. Al abrir un empleado se ven sus devengos y deducciones y se registran o quitan sus
novedades, y la nomina se recalcula al momento.

- `GET/POST /payrolls/:id/novelties` y `DELETE /payrolls/:id/novelties/:source/:noveltyId`
  (`PayrollNoveltiesUseCase`). Las novedades se guardan donde ya vivian, aprobadas de una vez, con los mismos casos
  de uso de su modulo (exportados de `timetracking.container.ts`):
  - vacaciones, incapacidades, licencias y ausencias van a Horarios;
  - la bonificacion no salarial va a `PayrollBonus`, con fecha de cierre del periodo;
  - «otra deduccion» va a `PayrollDeduction` como libranza con total igual a la cuota, y se salda al aprobar.
  - Vacaciones, incapacidades, licencias y ausencias exigen el permiso `timeoff.manage`.
- **Horas extra y recargos digitados**: tabla nueva `PayrollHourNovelty`, migracion
  `20261222120000_payroll_hour_novelties`.
  - Hay 7 clases de hora: extra diurna o nocturna, recargo nocturno, dominical o festivo diurno o nocturno, y extra
    dominical diurna o nocturna.
  - Se suman a las horas de las marcaciones del reloj en `calculateEmployeePayroll` (parametro `manualHours`).
  - El recargo dominical usa el porcentaje legal vigente al cierre del periodo.
- **Quitar una novedad**:
  - Solo se puede con la nomina en borrador o calculada.
  - Vacaciones, licencias e incapacidades quedan rechazadas con la nota «Quitada al liquidar la nomina». Las
    ausencias se borran.
  - No se puede quitar lo que se cruza con otro periodo ni las deducciones recurrentes. La pantalla muestra un
    candado con el motivo.
- **Limitaciones**:
  - No hay bonificacion salarial digitada, solo la no salarial.
  - La «otra deduccion» de una sola vez tambien aparece en otras nominas en borrador del mismo empleado hasta que
    se apruebe una.
- Verificado en vivo con la demo: horas, vacaciones, incapacidad, licencia, ausencia y deduccion se agregan y se
  quitan, y el neto vuelve al valor anterior.

## Formato de nomina igual al de la factura (2026-12-22)

El desprendible (`renderPayslipPdf`) y la representacion grafica de la nomina electronica
(`GET /electronic-invoicing/payroll-details/:id/pdf`) usan un solo diseño, `shared/pdf/payroll-pdf-renderer.ts`, con
los colores y recuadros de la factura electronica (`shared/pdf/pdf-style.ts`, compartido con `pdfkit-ride-renderer.ts`).

**Contenido del documento:**
- Encabezado con logo y datos de la empresa, el QR (solo en la nomina electronica) y un recuadro con el tipo de
  documento, el numero o periodo y el estado ante la DIAN.
- Recuadros de trabajador (documento, cargo, contrato, salario basico, forma de pago) y de periodo de pago (desde,
  hasta, fecha de pago, dias).
- Devengados (con cantidad de dias u horas) y deducciones (con su porcentaje), lado a lado.
- Totales, neto a pagar en letras y novedades del periodo.
- Firmas «Recibí conforme» solo en el desprendible, y el CUNE y la nota legal al pie.

**De donde salen los renglones** (`shared/pdf/payroll-concepts.ts`):
- Desprendible: de los `PayrollItem` de la liquidacion, y si faltan, del resumen guardado.
- Nomina electronica: de lo que se envio a Factus (`providerRequest`), que trae todos los conceptos.
- Si no hay `providerRequest`, se usa el XML guardado. Si ese XML no trae al empleador, la razon social y el NIT
  salen de la empresa.
- **Comparado con lo que emitio Siigo** (2026-12-22, contra los XML archivados DNE123 y DS-1-18 de TecniNacional):
  - **Nomina electronica**: el PDF ahora muestra tambien los campos que trae el XML de Siigo y que faltaban: fecha
    de ingreso, tiempo laborado (dias calendario, 235 en DNE123 como Siigo), fecha de generacion, tipo de
    trabajador, salario integral y lugar de trabajo.
  - **Documento soporte** (`supportDocumentDetailsFromRequest` en electronic-invoicing): el PDF ya no muestra solo
    totales. Ahora sale con lo enviado a Factus:
    - renglones con cantidad, valor unitario y retencion del renglon;
    - retenciones restando y neto a pagar;
    - forma de pago (contado o credito con vencimiento) y fecha de la operacion (acumulado semanal);
    - direccion y ciudad del proveedor.
- **Escoger empleados (como Siigo, 2026-12-22)**: al crear la nomina se marcan los empleados que entran (todos por defecto; `Payroll.employeeIds`, vacio = todos los activos). En «Liquidar nomina»: «+ Agregar empleado» y el icono «Quitar de esta nomina» (`POST /payrolls/:id/employees`, recalcula). La nomina electronica sale solo para los empleados que quedaron en la nomina.
