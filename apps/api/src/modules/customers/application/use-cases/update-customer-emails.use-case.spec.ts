import { describe, expect, it } from "vitest";
import type { CustomerRecord, ICustomerRepository } from "../../domain/customer.repository";
import { UpdateCustomerEmailsUseCase } from "./update-customer-emails.use-case";

class FakeRepo implements Partial<ICustomerRepository> {
  saved: string[] | null = null;
  constructor(private readonly customer: Pick<CustomerRecord, "id" | "email">) {}
  async findByIdOrThrow(): Promise<CustomerRecord> {
    return { ...this.customer, additionalEmails: [] } as unknown as CustomerRecord;
  }
  async updateAdditionalEmails(_id: string, emails: string[]): Promise<CustomerRecord> {
    this.saved = emails;
    return { ...this.customer, additionalEmails: emails } as unknown as CustomerRecord;
  }
}

describe("UpdateCustomerEmailsUseCase", () => {
  it("lowercases, removes duplicates and drops the primary email", async () => {
    const repo = new FakeRepo({ id: "c-1", email: "Compras@Cliente.co" });
    await new UpdateCustomerEmailsUseCase(repo as unknown as ICustomerRepository).execute("c-1", [
      "Pagaduria@cliente.co",
      "pagaduria@cliente.co ",
      "compras@cliente.co",
      "contador@cliente.co",
    ]);
    expect(repo.saved).toEqual(["pagaduria@cliente.co", "contador@cliente.co"]);
  });

  it("allows clearing the list", async () => {
    const repo = new FakeRepo({ id: "c-1", email: null });
    await new UpdateCustomerEmailsUseCase(repo as unknown as ICustomerRepository).execute("c-1", []);
    expect(repo.saved).toEqual([]);
  });
});
