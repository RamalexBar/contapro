import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
// Mismo import "zod/v4" que claude-invoice-extraction.service.ts (lo exige zodOutputFormat).
import { z } from "zod/v4";
import { env } from "../../../config/env";
import { ValidationError } from "../../../shared/errors/app-error";
import { toDocumentContentBlock, toFriendlyAiError, type DocumentFileInput } from "../../../shared/ai/document-file";
import type { ExtractedQuote, IQuoteExtractionService } from "../domain/quote-extraction.port";

const extractionSchema = z.object({
  customerName: z.string().nullable().describe("Nombre o razon social del cliente al que va dirigida la cotizacion"),
  customerDocument: z.string().nullable().describe("NIT o cedula del cliente, solo numeros, sin puntos, espacios ni digito de verificacion"),
  quoteNumber: z.string().nullable().describe("Numero o consecutivo de la cotizacion, si aparece"),
  items: z
    .array(
      z.object({
        description: z.string().describe("Descripcion del renglon tal como aparece (producto, servicio u obra)"),
        quantity: z.number().nullable().describe("Cantidad"),
        unitPrice: z.number().nullable().describe("Valor unitario ANTES de IVA y despues del descuento del renglon"),
        taxPercent: z.number().nullable().describe("Porcentaje de IVA del renglon (19, 5 o 0), null si no se indica"),
      })
    )
    .describe("Un elemento por renglon de la cotizacion, en el mismo orden. Sin subtotales, totales, IVA ni descuentos globales."),
  observation: z.string().nullable().describe("Condiciones relevantes para la factura (ej. forma de pago, contrato u orden de compra), maximo 250 caracteres; null si no hay"),
  warnings: z.array(z.string()).describe("Notas cortas en español sobre datos ilegibles o que el usuario deberia revisar. Lista vacia si todo se leyo con confianza."),
});

const EXTRACTION_PROMPT = `Estas leyendo una cotizacion colombiana (PDF o foto) para precargar una factura electronica de venta. Extrae unicamente lo que dice el documento: si un dato no aparece o no se puede leer con confianza, devuelve null en vez de adivinar. En "items" copia cada renglon. Si el valor unitario impreso incluye IVA, calcula el valor antes de IVA y anotalo en "warnings". Si la cotizacion usa AIU (Administracion, Imprevistos, Utilidad), copia los renglones de obra sin el AIU y anota en "warnings" los porcentajes de AIU que aparezcan, para que el usuario use el boton "Agregar AIU". No incluyas renglones de subtotal, IVA, total, anticipos ni descuentos globales.`;

/**
 * Lectura de cotizaciones hechas fuera de Contapro via Claude API, mismo patron que
 * ClaudeInvoiceExtractionService (lectura de facturas de compra). Solo lectura: devuelve un
 * borrador que el usuario revisa en el formulario de Factura electronica antes de emitir.
 */
export class ClaudeQuoteExtractionService implements IQuoteExtractionService {
  async extract(file: DocumentFileInput): Promise<ExtractedQuote> {
    if (!env.ANTHROPIC_API_KEY) {
      throw new ValidationError("ANTHROPIC_API_KEY no esta configurada");
    }

    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const response = await client.beta.messages.parse({
        model: "claude-opus-5-5",
        // Si el modelo declina por sus filtros de seguridad, la API reintenta sola con otro modelo.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        max_tokens: 16000,
        output_config: { effort: "medium", format: betaZodOutputFormat(extractionSchema) },
        messages: [{ role: "user", content: [toDocumentContentBlock(file) as never, { type: "text", text: EXTRACTION_PROMPT }] }],
      })
      .catch((err: unknown) => {
        throw toFriendlyAiError(err);
      });

    if (!response.parsed_output) {
      throw new ValidationError("No se pudo leer la cotizacion -- intente con el PDF original o una foto mas clara");
    }
    return response.parsed_output;
  }
}
