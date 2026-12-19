export type PendingSupportStatus = "PENDING" | "POSTED" | "DISCARDED";
export type PendingSupportDocumentType = "PURCHASE" | "EXPENSE";

export interface PendingSupportRecord {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  note: string | null;
  status: PendingSupportStatus;
  documentType: PendingSupportDocumentType | null;
  documentId: string | null;
  documentLabel: string | null;
  uploadedById: string;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface CreatePendingSupportData {
  fileName: string;
  mimeType: string;
  data: Buffer;
  note: string | null;
  uploadedById: string;
}

export interface IPendingSupportRepository {
  create(data: CreatePendingSupportData): Promise<PendingSupportRecord>;
  list(filter: { status?: PendingSupportStatus }): Promise<PendingSupportRecord[]>;
  findById(id: string): Promise<PendingSupportRecord | null>;
  readFile(id: string): Promise<{ fileName: string; mimeType: string; data: Buffer } | null>;
  /** Cambia el estado solo si sigue PENDING; false si alguien ya lo resolvio. */
  resolve(
    id: string,
    data: { status: "POSTED" | "DISCARDED"; documentType?: PendingSupportDocumentType; documentId?: string; documentLabel?: string }
  ): Promise<boolean>;
}
