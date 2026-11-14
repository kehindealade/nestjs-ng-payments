import {
  Bank, ChargeAuthorizationInput, InitializePaymentInput, InitializedPayment, Payment, ProviderName,
  Refund, ResolvedAccount, TransactionQuery, Transfer, TransferInput,
} from '../payments.types';

/** What every provider implements. Amounts are always kobo. */
export interface PaymentProvider {
  readonly name: ProviderName;
  initializePayment(input: InitializePaymentInput & { reference: string; currency: string }): Promise<InitializedPayment>;
  verifyPayment(reference: string): Promise<Payment>;
  chargeAuthorization(input: ChargeAuthorizationInput & { reference: string; currency: string }): Promise<Payment>;
  refund(reference: string, amount?: number): Promise<Refund>;
  transactions(query: TransactionQuery): AsyncGenerator<Payment>;
  transfer(input: TransferInput & { currency: string }): Promise<Transfer>;
  findTransfer(reference: string): Promise<Transfer | null>;
  listBanks(): Promise<Bank[]>;
  resolveAccount(accountNumber: string, bankCode: string): Promise<ResolvedAccount>;
}
