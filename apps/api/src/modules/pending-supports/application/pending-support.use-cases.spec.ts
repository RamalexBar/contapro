import { describe, expect, it, vi } from "vitest";
import { PendingSupportUseCases } from "./pending-support.use-cases";
import type { IPendingSupportRepository, PendingSupportRecord } from "../domain/pending-support.repository";

vi.mock("../../../shared/context/request-context", () => ({ getTenantContext: () => ({ userId: "u1" }) }));

class FakeRepo implements IPendingSupportRepository {
  rows: PendingSupportRecord[] = [];
  files = new Map<string, Buffer>();
  async create(d: Parameters<IPendingSupportRepository["create"]>[0]) {
    const r: PendingSupportRecord = {
      id: `s${this.rows.length + 1}`, fileName: d.fileName, mimeType: d.mimeType, size: d.data.length, note: d.note, status: "PENDING",
      documentType: null, documentId: null, documentLabel: null, uploadedById: d.uploadedById, createdAt: new Date(), resolvedAt: null,
    };
    this.rows.push(r);
    this.files.set(r.id, d.data);
    return r;
  }
  async list(f: { status?: string }) { return this.rows.filter((r) => !f.status || r.status === f.status); }
  async findById(id: string) { return this.rows.find((r) => r.id === id) ?? null; }
  async readFile(id: string) { const r = await this.findById(id); return r ? { fileName: r.fileName, mimeType: r.mimeType, data: this.files.get(id)! } : null; }
  async resolve(id: string, d: Parameters<IPendingSupportRepository["resolve"]>[1]) {
    const r = this.rows.find((x) => x.id === id && x.status === "PENDING");
    if (!r) return false;
    Object.assign(r, d, { resolvedAt: new Date() });
    return true;
  }
}

const setup = () => {
  const repo = new FakeRepo();
  const audit = { record: vi.fn(async () => {}) };
  return { repo, audit, uc: new PendingSupportUseCases(repo, audit) };
};

describe("PendingSupportUseCases", () => {
  it("uploads a support as pending and posts it once with the document", async () => {
    const { uc, repo, audit } = setup();
    const s = await uc.upload({ fileName: "factura.jpg", mimeType: "image/jpeg", data: Buffer.from("x"), note: " taxi " });
    expect(s).toMatchObject({ status: "PENDING", note: "taxi", uploadedById: "u1", size: 1 });
    await uc.post(s.id, { documentType: "EXPENSE", documentId: "e1", documentLabel: "Taxi" });
    expect(repo.rows[0]).toMatchObject({ status: "POSTED", documentType: "EXPENSE", documentId: "e1" });
    await expect(uc.post(s.id, { documentType: "EXPENSE", documentId: "e2", documentLabel: "x" })).rejects.toThrow(/ya fue causado/);
    await expect(uc.discard(s.id)).rejects.toThrow(/ya fue causado/);
    expect(audit.record).toHaveBeenCalledTimes(2);
  });

  it("rejects unsupported or empty files", async () => {
    const { uc } = setup();
    await expect(uc.upload({ fileName: "a.exe", mimeType: "application/x-msdownload", data: Buffer.from("x") })).rejects.toThrow(/imagen/);
    await expect(uc.upload({ fileName: "a.pdf", mimeType: "application/pdf", data: Buffer.alloc(0) })).rejects.toThrow(/vacío/);
  });

  it("discards a pending support", async () => {
    const { uc, repo } = setup();
    const s = await uc.upload({ fileName: "a.pdf", mimeType: "application/pdf", data: Buffer.from("x") });
    await uc.discard(s.id);
    expect(await uc.list("PENDING")).toEqual([]);
    expect(repo.rows[0]!.status).toBe("DISCARDED");
  });
});
