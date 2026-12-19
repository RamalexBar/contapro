import { env } from "../../../config/env";
import { authenticateFactus, type FactusOAuthCredentials } from "./factus-auth";
import type { IRadianClient, RadianEventCode, RadianEventResult, RadianPerson } from "../domain/radian";

/** Cuerpo del evento (developers.factus.com.co/recepcion-de-documentos/emitir-evento). */
export function buildRadianEventBody(person: RadianPerson, claimConceptCode?: string): Record<string, unknown> {
  return {
    ...(claimConceptCode ? { claim_concept_code: claimConceptCode } : {}),
    identification_document_code: person.identificationDocumentCode,
    identification: person.identification.replace(/\D/g, ""),
    // La tabla de Factus usa codigos DIAN (31 = NIT); su pagina de eventos menciona 6, se aceptan ambos.
    ...(person.identificationDocumentCode === 31 || person.identificationDocumentCode === 6 || person.dv ? { dv: person.dv ?? "" } : {}),
    first_name: person.firstName.trim(),
    last_name: person.lastName.trim(),
    job_title: person.jobTitle.trim(),
    organization_department: person.department.trim(),
  };
}

/** Mensaje legible de una respuesta de Factus ({ message, errors: { campo: [..] } } o texto). */
export function factusMessage(raw: string): string | null {
  try {
    const json = JSON.parse(raw) as { message?: unknown; errors?: unknown; data?: { message?: unknown } };
    const parts: string[] = [];
    if (typeof json.message === "string") parts.push(json.message);
    if (json.errors && typeof json.errors === "object") {
      for (const value of Object.values(json.errors as Record<string, unknown>)) {
        if (Array.isArray(value)) parts.push(...value.map(String));
        else if (typeof value === "string") parts.push(value);
      }
    }
    if (!parts.length && typeof json.data?.message === "string") parts.push(json.data.message);
    return parts.length ? parts.join(" · ").slice(0, 500) : null;
  } catch {
    return raw.trim() ? raw.trim().slice(0, 500) : null;
  }
}

/** Id de la factura recibida en la lista de Factus (data.data[].id segun su documentacion). */
export function receivedBillId(raw: string, cufe: string): string | null {
  try {
    const json = JSON.parse(raw) as { data?: unknown };
    const data = json.data as { data?: unknown; id?: unknown } | unknown[] | undefined;
    const list = Array.isArray(data) ? data : Array.isArray((data as { data?: unknown })?.data) ? ((data as { data: unknown[] }).data) : data ? [data] : [];
    const rows = list as Array<{ id?: unknown; cufe?: unknown; track_id?: unknown }>;
    const match = rows.find((r) => String(r.cufe ?? r.track_id ?? "").toLowerCase() === cufe) ?? (rows.length === 1 ? rows[0] : undefined);
    return match?.id != null ? String(match.id) : null;
  } catch {
    return null;
  }
}

/**
 * Eventos RADIAN por Factus. La factura del proveedor tiene que estar en «Recepcion» de Factus: se busca por CUFE y,
 * si no esta, se carga con POST /v2/receptions/upload (track_id = CUFE). Despues se emite el evento con
 * PATCH /v2/receptions/bills/:id/radian/events/:codigo. Factus no documenta el cuerpo de las respuestas: cualquier
 * 2xx se toma como aceptado y el motivo de un rechazo se lee de message/errors.
 */
export class FactusRadianClient implements IRadianClient {
  async sendEvent(
    credentialsJson: string,
    input: { cufe: string; eventCode: RadianEventCode; person: RadianPerson; claimConceptCode?: string }
  ): Promise<RadianEventResult> {
    const token = await authenticateFactus(JSON.parse(credentialsJson) as FactusOAuthCredentials);
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" };
    const cufe = input.cufe.toLowerCase();

    const find = async () => {
      const res = await fetch(`${env.FACTUS_BASE_URL}/v2/receptions/bills?filter%5Bcufe%5D=${encodeURIComponent(cufe)}`, { headers });
      const raw = await res.text();
      return res.ok ? receivedBillId(raw, cufe) : null;
    };

    let billId = await find();
    if (!billId) {
      const res = await fetch(`${env.FACTUS_BASE_URL}/v2/receptions/upload`, { method: "POST", headers, body: JSON.stringify({ track_id: cufe }) });
      const raw = await res.text();
      if (!res.ok) {
        return { status: "REJECTED", message: `Factus no pudo cargar la factura del proveedor: ${factusMessage(raw) ?? `status ${res.status}`}`, rawResponse: raw };
      }
      billId = receivedBillId(raw, cufe) ?? (await find());
      if (!billId) return { status: "REJECTED", message: "Factus cargó la factura pero no devolvió su id de recepción", rawResponse: raw };
    }

    const res = await fetch(`${env.FACTUS_BASE_URL}/v2/receptions/bills/${encodeURIComponent(billId)}/radian/events/${input.eventCode}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(buildRadianEventBody(input.person, input.claimConceptCode)),
    });
    const raw = await res.text();
    return res.ok
      ? { status: "ACCEPTED", message: factusMessage(raw), rawResponse: raw }
      : { status: "REJECTED", message: factusMessage(raw) ?? `Factus respondió status ${res.status}`, rawResponse: raw };
  }
}
