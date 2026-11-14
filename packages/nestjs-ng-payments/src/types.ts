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

/** What every provider implements. Amounts are always kobo. */
export interface PaymentProvider {
  readonly name: ProviderName;
  initializePayment(input: InitializePaymentInput & { reference: string; currency: string }): Promise<InitializedPayment>;
  verifyPayment(reference: string): Promise<Payment>;
  listBanks(): Promise<Bank[]>;
  resolveAccount(accountNumber: string, bankCode: string): Promise<ResolvedAccount>;
}
