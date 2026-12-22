-- Dia contable de los comprobantes al mediodia UTC (ver accountingDay en packages/shared-utils/src/dates.ts).
-- Fecha escrita (medianoche UTC exacta): ese mismo dia. Cualquier otro instante: su dia en Colombia (UTC-5).
-- Los que ya estan al mediodia (importaciones de Siigo) no cambian.
UPDATE "journal_entries"
SET "date" = CASE
  WHEN "date" = date_trunc('day', "date") THEN date_trunc('day', "date") + interval '12 hours'
  ELSE date_trunc('day', "date" - interval '5 hours') + interval '12 hours'
END
WHERE "date" <> date_trunc('day', "date") + interval '12 hours';
