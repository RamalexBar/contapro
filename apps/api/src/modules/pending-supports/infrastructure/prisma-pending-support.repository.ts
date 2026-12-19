import { randomUUID } from "node:crypto";
import { prisma } from "../../../shared/prisma/prisma-client";
import { getTenantContext } from "../../../shared/context/request-context";
import type { IObjectStorage } from "../../../shared/storage/object-storage";
import type {
  CreatePendingSupportData,
  IPendingSupportRepository,
  PendingSupportDocumentType,
  PendingSupportRecord,
  PendingSupportStatus,
} from "../domain/pending-support.repository";

const SELECT = {
  id: true, fileName: true, mimeType: true, size: true, note: true, status: true, documentType: true,
  documentId: true, documentLabel: true, uploadedById: true, createdAt: true, resolvedAt: true,
} as const;

type Row = Omit<PendingSupportRecord, "status" | "documentType"> & { status: string; documentType: string | null };
const toRecord = (r: Row): PendingSupportRecord => ({
  ...r,
  status: r.status as PendingSupportStatus,
  documentType: r.documentType as PendingSupportDocumentType | null,
});

/** Guarda el archivo en R2 si esta configurado; si no, en la base (como las fotos de productos). */
export class PrismaPendingSupportRepository implements IPendingSupportRepository {
  constructor(private readonly storage: IObjectStorage | null) {}

  async create(d: CreatePendingSupportData): Promise<PendingSupportRecord> {
    const id = randomUUID();
    let storageKey: string | null = null;
    if (this.storage) {
      storageKey = `companies/${getTenantContext().companyId}/pending-supports/${id}`;
      // Primero el archivo: si R2 falla no queda una fila apuntando a nada.
      await this.storage.put(storageKey, d.mimeType, d.data);
    }
    const row = await prisma.pendingSupport.create({
      data: {
        id,
        fileName: d.fileName,
        mimeType: d.mimeType,
        size: d.data.length,
        note: d.note,
        uploadedById: d.uploadedById,
        storageKey,
        data: storageKey ? null : new Uint8Array(d.data),
      } as never,
      select: SELECT,
    });
    return toRecord(row);
  }

  async list(filter: { status?: PendingSupportStatus }): Promise<PendingSupportRecord[]> {
    const rows = await prisma.pendingSupport.findMany({
      where: filter.status ? { status: filter.status } : undefined,
      orderBy: { createdAt: "desc" },
      select: SELECT,
    });
    return rows.map(toRecord);
  }

  async findById(id: string): Promise<PendingSupportRecord | null> {
    const row = await prisma.pendingSupport.findFirst({ where: { id }, select: SELECT });
    return row ? toRecord(row) : null;
  }

  async readFile(id: string) {
    const row = await prisma.pendingSupport.findFirst({ where: { id }, select: { fileName: true, mimeType: true, data: true, storageKey: true } });
    if (!row) return null;
    const data = row.storageKey && this.storage ? await this.storage.get(row.storageKey) : row.data ? Buffer.from(row.data) : null;
    return data ? { fileName: row.fileName, mimeType: row.mimeType, data } : null;
  }

  async resolve(id: string, d: { status: "POSTED" | "DISCARDED"; documentType?: PendingSupportDocumentType; documentId?: string; documentLabel?: string }) {
    const { count } = await prisma.pendingSupport.updateMany({
      where: { id, status: "PENDING" },
      data: { ...d, resolvedAt: new Date() },
    });
    return count === 1;
  }
}
