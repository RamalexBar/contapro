import { describe, expect, it } from "vitest";
import type { CustomerRecord, ICustomerRepository } from "../../../customers/domain/customer.repository";
import type { ExtractedQuote, IQuoteExtractionService } from "../../domain/quote-extraction.port";
import { ExtractQuoteUseCase } from "./extract-quote.use-case";

const QUOTE: ExtractedQuote = {
  customerName: "Constructora Andina S.A.S.",
  customerDocument: "900.438.286-5",
  quoteNumber: "COT-15",
  items: [{ description: "Instalacion electrica bloque B", quantity: 1, unitPrice: 2_500_000, taxPercent: 19 }],
  observation: null,
  warnings: [],
};

class FakeExtraction implements IQuoteExtractionService {
  constructor(private readonly quote: ExtractedQuote) {}
  async extract(): Promise<ExtractedQuote> {
    return this.quote;
  }
}

function repoWith(documentNumbers: string[]): ICustomerRepository {
  return {
    findByDocumentNumber: async (doc: string) =>
      documentNumbers.includes(doc) ? ({ id: `c-${doc}`, name: "Constructora Andina", documentNumber: doc } as CustomerRecord) : null,
  } as unknown as ICustomerRepository;
}

const FILE = { base64: "JVBERi0=", mediaType: "application/pdf" as const };

describe("ExtractQuoteUseCase", () => {
  it("returns the lines and matches the customer by NIT without check digit", async () => {
    const result = await new ExtractQuoteUseCase(new FakeExtraction(QUOTE), repoWith(["900438286"])).execute(FILE);
    expect(result.extracted.items).toHaveLength(1);
    expect(result.matchedCustomer).toEqual({ id: "c-900438286", name: "Constructora Andina", documentNumber: "900438286" });
  });

  it("also matches a customer saved with the check digit", async () => {
    const result = await new ExtractQuoteUseCase(new FakeExtraction(QUOTE), repoWith(["900438286-5"])).execute(FILE);
    expect(result.matchedCustomer?.id).toBe("c-900438286-5");
  });

  it("returns no customer when the document is missing or unknown", async () => {
    const none = await new ExtractQuoteUseCase(new FakeExtraction({ ...QUOTE, customerDocument: null }), repoWith(["900438286"])).execute(FILE);
    expect(none.matchedCustomer).toBeNull();
    const unknown = await new ExtractQuoteUseCase(new FakeExtraction(QUOTE), repoWith([])).execute(FILE);
    expect(unknown.matchedCustomer).toBeNull();
  });
});
