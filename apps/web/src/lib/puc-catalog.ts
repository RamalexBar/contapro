/**
 * Catalogo de referencia del PUC colombiano (Decreto 2650 de 1993) para las clases de gastos y
 * costos (5, 6 y 7): grupos, cuentas y las subcuentas mas usadas por una pyme. Sirve para el
 * buscador de cuentas (PucAccountPicker): el usuario escribe "7" o "papeleria" y elige, sin tener
 * el PUC impreso a la mano.
 *
 * Es solo una ayuda para elegir el codigo: la cuenta se crea en el plan de cuentas de la empresa
 * la primera vez que se usa (upsertByCode en el backend), y si la empresa ya tiene ese codigo con
 * otro nombre, el buscador muestra el nombre de la empresa (es el que sale en los libros).
 */
export interface PucEntry {
  code: string;
  name: string;
}

/** Subcuentas de "Gastos de personal" (5105). En el PUC se repiten con el mismo sufijo en ventas
 * (5205) y como mano de obra directa en costos (7205). */
const PERSONAL_SUBACCOUNTS: Array<[string, string]> = [
  ["03", "Salario integral"],
  ["06", "Sueldos"],
  ["15", "Horas extras y recargos"],
  ["18", "Comisiones"],
  ["21", "Viaticos"],
  ["24", "Incapacidades"],
  ["27", "Auxilio de transporte"],
  ["30", "Cesantias"],
  ["33", "Intereses sobre cesantias"],
  ["36", "Prima de servicios"],
  ["39", "Vacaciones"],
  ["42", "Primas extralegales"],
  ["45", "Auxilios"],
  ["48", "Bonificaciones"],
  ["51", "Dotacion y suministro a trabajadores"],
  ["60", "Indemnizaciones laborales"],
  ["63", "Capacitacion al personal"],
  ["66", "Gastos deportivos y de recreacion"],
  ["68", "Aportes a riesgos laborales (ARL)"],
  ["69", "Aportes a salud (EPS)"],
  ["70", "Aportes a fondos de pension"],
  ["72", "Aportes a cajas de compensacion familiar"],
  ["75", "Aportes ICBF"],
  ["78", "SENA"],
  ["84", "Gastos medicos y drogas"],
  ["95", "Otros gastos de personal"],
];

/** Cuentas de los grupos 51 (administracion) y 52 (ventas): mismo sufijo, mismas subcuentas. */
const OPERATING_ACCOUNTS: Array<{ suffix: string; name: string; sub?: Array<[string, string]> }> = [
  { suffix: "05", name: "Gastos de personal", sub: PERSONAL_SUBACCOUNTS },
  {
    suffix: "10",
    name: "Honorarios",
    sub: [
      ["05", "Junta directiva"],
      ["10", "Revisoria fiscal"],
      ["15", "Auditoria externa"],
      ["20", "Avaluos"],
      ["25", "Asesoria juridica"],
      ["30", "Asesoria financiera"],
      ["35", "Asesoria tecnica"],
      ["95", "Otros honorarios"],
    ],
  },
  {
    suffix: "15",
    name: "Impuestos",
    sub: [
      ["05", "Industria y comercio"],
      ["10", "Timbres"],
      ["15", "Predial (propiedad raiz)"],
      ["40", "De vehiculos"],
      ["95", "Otros impuestos"],
    ],
  },
  {
    suffix: "20",
    name: "Arrendamientos",
    sub: [
      ["05", "Arrendamiento de terrenos"],
      ["10", "Arrendamiento de construcciones y edificaciones (local, oficina, bodega)"],
      ["15", "Arrendamiento de maquinaria y equipo"],
      ["20", "Arrendamiento de equipo de oficina"],
      ["25", "Arrendamiento de equipo de computacion y comunicacion"],
      ["40", "Arrendamiento de flota y equipo de transporte"],
      ["95", "Otros arrendamientos"],
    ],
  },
  {
    suffix: "25",
    name: "Contribuciones y afiliaciones",
    sub: [
      ["05", "Contribuciones"],
      ["10", "Afiliaciones y sostenimiento"],
    ],
  },
  {
    suffix: "30",
    name: "Seguros",
    sub: [
      ["05", "Seguro de manejo"],
      ["10", "Seguro de cumplimiento"],
      ["20", "Seguro de vida colectiva"],
      ["25", "Seguro de incendio"],
      ["35", "Seguro de sustraccion y hurto"],
      ["40", "Seguro de flota y equipo de transporte"],
      ["60", "Seguro de responsabilidad civil"],
      ["95", "Otros seguros"],
    ],
  },
  {
    suffix: "35",
    name: "Servicios",
    sub: [
      ["05", "Aseo y vigilancia"],
      ["10", "Temporales"],
      ["15", "Asistencia tecnica"],
      ["20", "Procesamiento electronico de datos"],
      ["25", "Acueducto y alcantarillado"],
      ["30", "Energia electrica"],
      ["35", "Telefono"],
      ["40", "Correo, portes y telegramas"],
      ["50", "Transporte, fletes y acarreos"],
      ["55", "Gas"],
      ["95", "Otros servicios"],
    ],
  },
  {
    suffix: "40",
    name: "Gastos legales",
    sub: [
      ["05", "Notariales"],
      ["10", "Registro mercantil"],
      ["15", "Tramites y licencias"],
      ["95", "Otros gastos legales"],
    ],
  },
  {
    suffix: "45",
    name: "Mantenimiento y reparaciones",
    sub: [
      ["05", "Mantenimiento de terrenos"],
      ["10", "Mantenimiento de construcciones y edificaciones"],
      ["15", "Mantenimiento de maquinaria y equipo"],
      ["20", "Mantenimiento de equipo de oficina"],
      ["25", "Mantenimiento de equipo de computacion y comunicacion"],
      ["40", "Mantenimiento de flota y equipo de transporte"],
    ],
  },
  {
    suffix: "50",
    name: "Adecuacion e instalacion",
    sub: [
      ["05", "Instalaciones electricas"],
      ["10", "Arreglos ornamentales"],
      ["15", "Reparaciones locativas"],
      ["95", "Otras adecuaciones"],
    ],
  },
  {
    suffix: "55",
    name: "Gastos de viaje",
    sub: [
      ["05", "Alojamiento y manutencion"],
      ["15", "Pasajes aereos"],
      ["20", "Pasajes terrestres"],
      ["95", "Otros gastos de viaje"],
    ],
  },
  {
    suffix: "60",
    name: "Depreciaciones",
    sub: [
      ["05", "Depreciacion de construcciones y edificaciones"],
      ["10", "Depreciacion de maquinaria y equipo"],
      ["15", "Depreciacion de equipo de oficina"],
      ["20", "Depreciacion de equipo de computacion y comunicacion"],
      ["35", "Depreciacion de flota y equipo de transporte"],
    ],
  },
  { suffix: "65", name: "Amortizaciones" },
  {
    suffix: "95",
    name: "Diversos",
    sub: [
      ["05", "Comisiones"],
      ["10", "Libros, suscripciones, periodicos y revistas"],
      ["20", "Gastos de representacion y relaciones publicas"],
      ["25", "Elementos de aseo y cafeteria"],
      ["30", "Utiles, papeleria y fotocopias"],
      ["35", "Combustibles y lubricantes"],
      ["40", "Envases y empaques"],
      ["45", "Taxis y buses"],
      ["50", "Estampillas"],
      ["60", "Casino y restaurante"],
      ["65", "Parqueaderos"],
      ["95", "Otros gastos diversos"],
    ],
  },
  { suffix: "99", name: "Provisiones" },
];

function operatingGroup(prefix: "51" | "52", label: string): PucEntry[] {
  const out: PucEntry[] = [];
  for (const account of OPERATING_ACCOUNTS) {
    const code = prefix + account.suffix;
    out.push({ code, name: `${account.name} (${label})` });
    for (const [sub, name] of account.sub ?? []) out.push({ code: code + sub, name });
  }
  return out;
}

export const PUC_CATALOG: PucEntry[] = [
  { code: "5", name: "Gastos" },
  { code: "51", name: "Gastos operacionales de administracion" },
  ...operatingGroup("51", "administracion"),
  { code: "52", name: "Gastos operacionales de ventas" },
  ...operatingGroup("52", "ventas"),
  { code: "53", name: "Gastos no operacionales" },
  { code: "5305", name: "Gastos financieros" },
  { code: "530505", name: "Gastos bancarios" },
  { code: "530515", name: "Comisiones bancarias" },
  { code: "530520", name: "Intereses" },
  { code: "530525", name: "Diferencia en cambio" },
  { code: "530535", name: "Descuentos comerciales condicionados" },
  { code: "5310", name: "Perdida en venta y retiro de bienes" },
  { code: "5315", name: "Gastos extraordinarios" },
  { code: "5395", name: "Gastos diversos no operacionales" },
  { code: "54", name: "Impuesto de renta y complementarios" },
  { code: "5405", name: "Impuesto de renta y complementarios" },

  { code: "6", name: "Costos de ventas" },
  { code: "61", name: "Costo de ventas y de prestacion de servicios" },
  { code: "6105", name: "Agricultura, ganaderia, caza y silvicultura" },
  { code: "6120", name: "Industrias manufactureras" },
  { code: "6130", name: "Construccion" },
  { code: "6135", name: "Comercio al por mayor y al por menor" },
  { code: "6140", name: "Hoteles y restaurantes" },
  { code: "6145", name: "Transporte, almacenamiento y comunicaciones" },
  { code: "6155", name: "Actividades inmobiliarias, empresariales y de alquiler" },
  { code: "6160", name: "Ensenanza" },
  { code: "6165", name: "Servicios sociales y de salud" },
  { code: "6170", name: "Otras actividades de servicios comunitarios, sociales y personales" },
  { code: "62", name: "Compras" },
  { code: "6205", name: "Compras de mercancias" },
  { code: "6210", name: "Compras de materias primas" },
  { code: "6215", name: "Compras de materiales indirectos" },

  { code: "7", name: "Costos de produccion o de operacion" },
  { code: "71", name: "Materia prima" },
  { code: "7105", name: "Materia prima" },
  { code: "72", name: "Mano de obra directa" },
  { code: "7205", name: "Mano de obra directa" },
  ...PERSONAL_SUBACCOUNTS.map(([sub, name]) => ({ code: `7205${sub}`, name: `${name} (mano de obra directa)` })),
  { code: "73", name: "Costos indirectos" },
  { code: "7305", name: "Costos indirectos" },
  { code: "74", name: "Contratos de servicios" },
  { code: "7405", name: "Contratos de servicios" },
];

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/**
 * Busca en el catalogo (mas las cuentas propias de la empresa, que pisan el nombre del catalogo):
 * si se escriben numeros, por codigo que empieza asi ("7" -> toda la clase 7); si se escriben
 * letras, por palabras del nombre ("papeleria", "arriendo local").
 */
export function searchPuc(query: string, ownAccounts: PucEntry[] = [], limit = 60): PucEntry[] {
  const byCode = new Map<string, PucEntry>();
  for (const entry of PUC_CATALOG) byCode.set(entry.code, entry);
  for (const own of ownAccounts) byCode.set(own.code, own);
  const all = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));

  const q = normalize(query.trim());
  if (!q) return all.filter((e) => e.code.length <= 2).slice(0, limit);
  if (/^\d+$/.test(q)) return all.filter((e) => e.code.startsWith(q)).slice(0, limit);
  const words = q.split(/\s+/);
  return all.filter((e) => words.every((w) => normalize(`${e.code} ${e.name}`).includes(w))).slice(0, limit);
}

/** Clase/grupo (1 o 2 digitos): solo agrupan, no se les puede cargar un gasto. */
export function isGroupingCode(code: string): boolean {
  return code.length <= 2;
}
