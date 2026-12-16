# Modulo: Empleados

Estado: **funcional** (CRUD completo). Ver `docs/ALCANCE.md` para el estado general del proyecto.

## Endpoints

- `GET /employees?branchId=&status=` — listar (permiso `employee.read`).
- `GET /employees/:id` — detalle (permiso `employee.read`).
- `POST /employees` — crear (permiso `employee.create`). Valida cedula colombiana con
  `isValidCedula` (`@erp/shared-utils`) cuando `documentType === "CC"`.
- `PATCH /employees/:id` — actualizar datos (permiso `employee.update`).
- `POST /employees/:id/deactivate` — dar de baja (`status: INACTIVE` + `terminationDate`, NO
  borra el registro) (permiso `employee.deactivate`).

Todas las mutaciones quedan auditadas (`EMPLOYEE_CREATED`, `EMPLOYEE_UPDATED`,
`EMPLOYEE_DEACTIVATED`).

## Importar empleados desde Excel (web)

`EmployeeListPage` → tarjeta "Importar empleados desde Excel" (`EmployeeImportCard.tsx`, logica en
`apps/web/src/features/employees/lib/employee-import.ts`). Todo se lee en el navegador con SheetJS
(`lib/spreadsheet.ts`); no hay endpoint masivo: cada fila valida se crea con el mismo
`POST /employees` del formulario y, si trae **fecha de retiro**, se da de baja enseguida con
`POST /employees/:id/deactivate` (sirve para cargar empleados que ya salieron y reportar nominas
atrasadas con "Nomina ya pagada", que incluye a quien trabajo en el mes aunque hoy este inactivo).

- Plantilla descargable con columnas obligatorias (cedula, primer nombre, primer apellido, cargo,
  tipo de contrato, salario basico, fecha de ingreso) y opcionales (segundo nombre/apellido, tipo de
  salario, horas por semana, retiro, direccion, telefono, correo, EPS, pension, ARL, caja, banco y
  cuenta). Detecta las columnas por alias, tambien en exportaciones de otros programas.
- Acepta fechas como fecha de Excel, `dd/mm/aaaa` o `aaaa-mm-dd`; tipo de documento y contrato en
  texto libre ("Cédula de ciudadanía", "Término fijo"...); ARL en romano o 1-5.
- Revision previa fila por fila: errores, cedulas repetidas en el archivo y cedulas que ya existen
  (se omiten, no se modifican). Solo al confirmar se crean; el resultado queda por fila (los
  errores del backend, ej. cedula invalida, se muestran en su fila).
- Verificado: typecheck y lectura de un Excel de prueba (fechas en los tres formatos, retirado,
  repetida, fila con 8 errores, fila de ayuda de la plantilla ignorada). La creacion usa los
  endpoints existentes, sin cambios en el backend.


## Uso desde otros modulos

- `modules/timetracking`: usa `IEmployeeRepository.findByIdOrThrow` / `findByUserId` para
  resolver la sucursal del empleado y validar que un usuario solo marque su propia entrada/salida.
- `modules/payroll`: usa `IEmployeeRepository.listActiveForPeriod` para saber que empleados
  liquidar en un periodo (considera `hireDate`/`terminationDate`), y `findByIdOrThrow` para traer
  los datos del empleado (documento, cargo, tipo de contrato) al generar el PDF del desprendible
  de pago (`GET /payslips/:id/pdf`, ver `modules/payroll/README.md`).

## Pendiente (no implementado en esta iteracion)

- Vinculacion explicita de un `Employee` existente a un `User` recien creado desde la UI (hoy
  `Employee.userId` se puede setear a mano en la base, pero no hay endpoint dedicado).
- Reportes/exportables de nomina de personal.

## Ficha de empleado: correo, celular, banco y cuenta opcionales (2026-12-16)

Al crear y al editar un empleado en la web hay casillas opcionales de correo (desprendible por correo),
celular (WhatsApp), banco y numero de cuenta (archivo de pagos de nomina). Antes solo entraban por Excel.
Al editar, dejarlas vacias las borra (`null` en `updateEmployeeSchema`).
