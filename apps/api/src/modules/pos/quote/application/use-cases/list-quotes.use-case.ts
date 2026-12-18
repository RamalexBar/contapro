import type { IQuoteRepository, QuoteListItem } from "../../domain/quote.repository";

export class ListQuotesUseCase {
  constructor(private readonly repo: IQuoteRepository) {}
  async execute(): Promise<QuoteListItem[]> {
    return this.repo.list();
  }
}
