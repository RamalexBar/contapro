import { describe, expect, it, vi } from "vitest";
import { tenantStorage } from "../../../../shared/context/request-context";
import type { AuditService } from "../../../audit/application/audit.service";
import { nextRadianEvents, type IRadianClient, type IRadianEventStore, type RadianPurchase } from "../../domain/radian";
import { buildRadianEventBody, factusMessage, receivedBillId } from "../../infrastructure/factus-radian-client";
import { SendRadianEventUseCase } from "./send-radian-event.use-case";

vi.mock("../../../../shared/crypto/credential-cipher", () => ({ decryptCredential: () => "{}" }));

const cufe = "a".repeat(96);
const person = { identificationDocumentCode: 13, identification: "1.088.222.333", firstName: "Ana", lastName: "Gómez", jobTitle: "Contadora", department: "Contabilidad" };

function setup(purchase: Partial<RadianPurchase>, provider: "FACTUS" | "DIRECT" = "FACTUS") {
  const saved: unknown[] = [];
  const store: IRadianEventStore = {
    findPurchaseOrThrow: async () => ({ id: "p1", invoiceNumber: "FE-10", status: "REGISTERED", cufe, events: [], ...purchase }),
    setCufe: async () => undefined,
    saveEvent: async (d) => void saved.push(d),
  };
  const client: IRadianClient = { sendEvent: vi.fn(async () => ({ status: "ACCEPTED" as const, message: "ok", rawResponse: "{}" })) };
  const companyReader = { findByIdOrThrow: async () => ({ electronicInvoicingProvider: provider, factusCredentialsEncrypted: "enc" }) } as never;
  const audit = { record: async () => undefined } as unknown as AuditService;
  const run = (eventCode: "030" | "031" | "032" | "033", claimConceptCode?: string) =>
    tenantStorage.run({ companyId: "c1", branchId: null, userId: "u1", roles: [], permissions: new Set() }, () =>
      new SendRadianEventUseCase(store, companyReader, client, audit).execute({ purchaseId: "p1", eventCode, person, claimConceptCode })
    );
  return { run, saved, client };
}

describe("nextRadianEvents", () => {
  it("follows the DIAN order and stops after acceptance or claim", () => {
    expect(nextRadianEvents([])).toEqual(["030"]);
    expect(nextRadianEvents([{ eventCode: "030", status: "REJECTED" }])).toEqual(["030"]);
    expect(nextRadianEvents([{ eventCode: "030", status: "ACCEPTED" }])).toEqual(["032"]);
    expect(nextRadianEvents([{ eventCode: "030", status: "ACCEPTED" }, { eventCode: "032", status: "ACCEPTED" }])).toEqual(["033", "031"]);
    expect(nextRadianEvents([{ eventCode: "030", status: "ACCEPTED" }, { eventCode: "032", status: "ACCEPTED" }, { eventCode: "033", status: "ACCEPTED" }])).toEqual([]);
  });
});

describe("SendRadianEventUseCase", () => {
  it("sends the acknowledgement and saves the result", async () => {
    const { run, saved, client } = setup({});
    await expect(run("030")).resolves.toMatchObject({ status: "ACCEPTED" });
    expect(client.sendEvent).toHaveBeenCalledWith("{}", expect.objectContaining({ cufe, eventCode: "030" }));
    expect(saved).toHaveLength(1);
  });

  it("rejects an event out of order without calling the provider", async () => {
    const { run, client } = setup({});
    await expect(run("033")).rejects.toThrow("Primero debe enviar: Acuse de recibo");
    expect(client.sendEvent).not.toHaveBeenCalled();
  });

  it("requires a CUFE, Factus and a claim concept for claims", async () => {
    await expect(setup({ cufe: null }).run("030")).rejects.toThrow("no tiene CUFE");
    await expect(setup({}, "DIRECT").run("030")).rejects.toThrow("Factus");
    const accepted = [{ eventCode: "030", status: "ACCEPTED" }, { eventCode: "032", status: "ACCEPTED" }];
    await expect(setup({ events: accepted }).run("031")).rejects.toThrow("concepto");
    await expect(setup({ events: accepted }).run("031", "01")).resolves.toMatchObject({ status: "ACCEPTED" });
  });
});

describe("Factus RADIAN helpers", () => {
  it("builds the documented body", () => {
    expect(buildRadianEventBody(person)).toEqual({
      identification_document_code: 13,
      identification: "1088222333",
      first_name: "Ana",
      last_name: "Gómez",
      job_title: "Contadora",
      organization_department: "Contabilidad",
    });
    expect(buildRadianEventBody({ ...person, identificationDocumentCode: 31, dv: "5" }, "02")).toMatchObject({ claim_concept_code: "02", dv: "5" });
  });

  it("reads the received bill id and error messages", () => {
    expect(receivedBillId(JSON.stringify({ data: { data: [{ id: 77, cufe }] } }), cufe)).toBe("77");
    expect(receivedBillId(JSON.stringify({ data: { data: [] } }), cufe)).toBeNull();
    expect(factusMessage(JSON.stringify({ message: "Error", errors: { identification: ["es obligatorio"] } }))).toBe("Error · es obligatorio");
  });
});
