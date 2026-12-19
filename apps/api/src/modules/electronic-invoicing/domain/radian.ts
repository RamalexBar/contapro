/**
 * Eventos RADIAN sobre facturas de proveedores («Registro de eventos», como en Siigo). El orden lo exige la DIAN:
 * 030 acuse de recibo -> 032 recibo del bien o servicio -> 033 aceptacion expresa o 031 reclamo. 034 (aceptacion
 * tacita) no se envia: la genera el emisor si pasan 3 dias habiles despues del 032 sin reclamo ni aceptacion.
 */
export type RadianEventCode = "030" | "031" | "032" | "033";

export const RADIAN_EVENT_LABEL: Record<RadianEventCode, string> = {
  "030": "Acuse de recibo",
  "031": "Reclamo",
  "032": "Recibo del bien o servicio",
  "033": "Aceptación expresa",
};

/** Persona que recibe, acepta o reclama (la DIAN la exige en cada evento). */
export interface RadianPerson {
  /** Codigo DIAN del tipo de documento: 13 cedula, 31 NIT, 22 cedula de extranjeria... */
  identificationDocumentCode: number;
  identification: string;
  dv?: string;
  firstName: string;
  lastName: string;
  jobTitle: string;
  department: string;
}

export interface RadianEventRecord {
  eventCode: string;
  status: string;
}

export interface RadianEventResult {
  status: "ACCEPTED" | "REJECTED";
  message: string | null;
  rawResponse: string;
}

/** Proveedor tecnologico que envia el evento a la DIAN. */
export interface IRadianClient {
  sendEvent(credentialsJson: string, input: { cufe: string; eventCode: RadianEventCode; person: RadianPerson; claimConceptCode?: string }): Promise<RadianEventResult>;
}

export interface RadianPurchase {
  id: string;
  invoiceNumber: string;
  status: string;
  cufe: string | null;
  events: RadianEventRecord[];
}

export interface IRadianEventStore {
  findPurchaseOrThrow(id: string): Promise<RadianPurchase>;
  setCufe(purchaseId: string, cufe: string): Promise<void>;
  saveEvent(data: {
    purchaseId: string;
    eventCode: RadianEventCode;
    status: string;
    message: string | null;
    claimConceptCode: string | null;
    personJson: string;
    rawResponse: string | null;
    createdByUserId: string;
  }): Promise<void>;
}

/**
 * Eventos que se pueden enviar ahora, segun los ya aceptados por la DIAN. Despues de la aceptacion expresa o de un
 * reclamo no se envia nada mas.
 */
export function nextRadianEvents(events: RadianEventRecord[]): RadianEventCode[] {
  const done = new Set(events.filter((e) => e.status === "ACCEPTED").map((e) => e.eventCode));
  if (done.has("033") || done.has("031")) return [];
  if (!done.has("030")) return ["030"];
  if (!done.has("032")) return ["032"];
  return ["033", "031"];
}
