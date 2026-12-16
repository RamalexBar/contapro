export interface CreateBankAccountData {
  bankName: string;
  accountNumber: string;
  accountType: string;
}

export interface BankAccountRecord {
  id: string;
  bankName: string;
  accountNumber: string;
  accountType: string;
  currentBalance: number;
  /** Subcuenta del PUC (1110xx) donde se contabilizan sus movimientos -- ver BankLedgerAccounts. */
  ledgerAccountId: string | null;
  ledgerAccountCode: string | null;
  ledgerAccountName: string | null;
  /** Banco principal: ahi cae lo automatico que no elige banco (subcuenta isDefaultPosting). */
  isPrimary: boolean;
}

export interface IBankAccountRepository {
  create(data: CreateBankAccountData): Promise<BankAccountRecord>;
  list(): Promise<BankAccountRecord[]>;
  findByIdOrThrow(id: string): Promise<BankAccountRecord>;
  setLedgerAccount(id: string, ledgerAccountId: string): Promise<void>;
}
