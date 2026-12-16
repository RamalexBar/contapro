-- Conceptos de retencion en la fuente adicionales (2026-12-15) para todas las empresas que ya
-- existen; las nuevas los reciben de seedDefaultWithholdingConcepts. ON CONFLICT: no toca un
-- concepto que la empresa ya tenga con el mismo codigo.
INSERT INTO "withholding_concepts" ("id", "companyId", "code", "name", "type", "ratePercent", "minBaseUvt", "nonDeclarantRatePercent")
SELECT gen_random_uuid()::text, c."id", v.code, v.name, 'RETEFUENTE'::"WithholdingType", v.rate, v.base, NULL
FROM "companies" c
CROSS JOIN (VALUES
  ('RF-ARRIENDO-MUEBLES', 'Arrendamiento de maquinaria y equipo', 4.00, 0.00),
  ('RF-TRANSPORTE-CARGA', 'Transporte de carga (fletes, acarreos)', 1.00, 2.00),
  ('RF-TRANSPORTE-PASAJEROS', 'Transporte de pasajeros terrestre', 3.50, 10.00),
  ('RF-ASEO-VIGILANCIA', 'Aseo y vigilancia', 2.00, 2.00),
  ('RF-TEMPORALES', 'Empresas de servicios temporales', 1.00, 2.00),
  ('RF-HOTELES', 'Hoteles y restaurantes', 3.50, 2.00),
  ('RF-CONSTRUCCION', 'Contratos de construccion', 2.00, 10.00),
  ('RF-SOFTWARE', 'Software y soporte informatico', 3.50, 0.00),
  ('RF-COMBUSTIBLES', 'Compra de combustibles', 0.10, 0.00)
) AS v(code, name, rate, base)
ON CONFLICT ("companyId", "code") DO NOTHING;

-- El concepto "Arrendamientos" (3,5 %, base 10 UVT) es el de inmuebles: se aclara el nombre para no
-- confundirlo con el de maquinaria (4 %). Solo si la empresa no lo renombro.
UPDATE "withholding_concepts"
SET "name" = 'Arrendamiento de inmuebles (local, oficina, bodega)'
WHERE "code" = 'RF-ARRENDAMIENTOS' AND "name" = 'Arrendamientos';
