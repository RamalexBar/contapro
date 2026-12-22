-- Empleados escogidos para la nomina (como Siigo). Vacio = todos los activos del periodo.
ALTER TABLE "payrolls" ADD COLUMN "employeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
