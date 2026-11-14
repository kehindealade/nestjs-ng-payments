/** Payment providers this package supports. */
export type ProviderName = 'PAYSTACK' | 'FLUTTERWAVE';

/** Normalised payment status, the same for every provider. */
export type PaymentStatus = 'SUCCEEDED' | 'FAILED' | 'PENDING' | 'ABANDONED' | 'REVERSED';

/** Input for starting a payment. `amount` is in kobo. */
export interface InitializePaymentInput {
  provider?: ProviderName;
  email: string;
  amount: number;
  currency?: string;
  reference?: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}

/** A started payment: send the customer to `checkoutUrl`, keep `reference` to verify it later. */
export interface InitializedPayment {
  provider: ProviderName;
  reference: string;
  checkoutUrl: string;
}

/** A saved card that can be charged again without the customer. */
export interface CardAuthorization {
  code: string;
  last4: string | null;
  brand: string | null;
  expiry: string | null;
}

/** A verified payment. `amount` is in kobo; `raw` is the provider's original response. */
export interface Payment {
  provider: ProviderName;
  reference: string;
  providerReference: string;
  status: PaymentStatus;
  amount: number;
  currency: string;
  paidAt: Date | null;
  channel: string | null;
  customerEmail: string | null;
  authorization: CardAuthorization | null;
  raw: unknown;
}

/** A bank as the provider lists it. `code` is that provider's own code. */
export interface Bank {
  name: string;
  code: string;
}

/** The name on a bank account, from the provider's name enquiry. */
export interface ResolvedAccount {
  accountNumber: string;
  accountName: string;
  bankCode: string;
}

/** Input for charging a saved card. Use the email the provider has on record for the customer. */
export interface ChargeAuthorizationInput {
  provider?: ProviderName;
  authorizationCode: string;
  email: string;
  amount: number;
  currency?: string;
  reference?: string;
  callbackUrl?: string;
}

/** Normalised refund status. Refunds settle asynchronously on every provider. */
export type RefundStatus = 'PENDING' | 'PROCESSED' | 'FAILED';

/** A refund request. `amount` is in kobo; `transactionReference` is the payment it belongs to. */
export interface Refund {
  provider: ProviderName;
  id: string;
  transactionReference: string;
  amount: number;
  currency: string;
  status: RefundStatus;
  expectedAt: Date | null;
  raw: unknown;
}

/** Filters for paging through transaction history. Dates are inclusive. */
export interface TransactionQuery {
  provider?: ProviderName;
  from?: Date;
  to?: Date;
}

/** Normalised transfer status. */
export type TransferStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'REVERSED';

/**
 * Input for sending money to a bank account. `amount` is kobo. `reference` is required: save it before
 * calling, so you can always find out whether a transfer went out.
 */
export interface TransferInput {
  provider?: ProviderName;
  reference: string;
  amount: number;
  accountNumber: string;
  bankCode: string;
  accountName?: string;
  reason?: string;
  currency?: string;
}

/** A transfer as the provider reports it. `amount` is kobo. */
export interface Transfer {
  provider: ProviderName;
  reference: string;
  providerReference: string;
  status: TransferStatus;
  amount: number;
  currency: string;
  raw: unknown;
}

/** Normalised webhook event types. Events this package doesn't map yet arrive as `unhandled` with the original payload. */
export type PaymentEventType =
  | 'charge.succeeded'
  | 'charge.failed'
  | 'transfer.succeeded'
  | 'transfer.failed'
  | 'transfer.reversed'
  | 'unhandled';

/**
 * A verified webhook event. `name` is the provider's own event name, `amount` is kobo.
 * `payment` is set when the charge was re-checked against the provider's API.
 */
export interface PaymentEvent {
  key: string;
  provider: ProviderName;
  type: PaymentEventType;
  name: string;
  reference: string | null;
  amount: number | null;
  currency: string | null;
  payment: Payment | null;
  raw: unknown;
}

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
