import type { DocumentFileInput } from "../../../shared/ai/document-file";

/** Renglon de la cotizacion tal como viene en el documento, listo para una linea de factura. */
export interface ExtractedQuoteLine {
  description: string;
  quantity: number | null;
  /** Valor unitario ANTES de IVA y despues del descuento del renglon. */
  unitPrice: number | null;
  /** IVA % (19, 5 o 0); null si el documento no lo dice. */
  taxPercent: number | null;
}

/** Lo que se pudo leer de una cotizacion hecha fuera de Contapro (PDF o foto). */
export interface ExtractedQuote {
  customerName: string | null;
  /** NIT o cedula del cliente, solo numeros (sin DV ni puntos). */
  customerDocument: string | null;
  quoteNumber: string | null;
  items: ExtractedQuoteLine[];
  /** Condiciones o notas cortas que vale la pena pasar a "Observaciones". */
  observation: string | null;
  warnings: string[];
}

export interface IQuoteExtractionService {
  extract(file: DocumentFileInput): Promise<ExtractedQuote>;
}
