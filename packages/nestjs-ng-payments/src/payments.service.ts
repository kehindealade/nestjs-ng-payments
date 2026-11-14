import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PAYMENTS_OPTIONS, PaymentsModuleOptions } from './payments.options';
import { PaystackProvider } from './providers/paystack.provider';
import { FlutterwaveProvider } from './providers/flutterwave.provider';
import { assertKobo } from './money';
import {
  ChargeAuthorizationInput, InitializePaymentInput, PaymentProvider, ProviderName, TransactionQuery,
} from './types';

/** One API over every configured provider. Amounts in and out are kobo. */
@Injectable()
export class PaymentsService {
  private readonly providers = new Map<ProviderName, PaymentProvider>();
  private readonly defaultProvider: ProviderName;

  constructor(@Inject(PAYMENTS_OPTIONS) options: PaymentsModuleOptions) {
    const timeoutMs = options.timeoutMs ?? 15000;
    const live = process.env.NODE_ENV === 'production' || options.allowLiveKeys;

    if (options.paystack) {
      if (!options.paystack.secretKey.startsWith('sk_test_') && !live) {
        throw new Error('Live Paystack key used outside production. Set allowLiveKeys to allow it');
      }
      this.providers.set('PAYSTACK', new PaystackProvider(options.paystack.secretKey, timeoutMs));
    }
    if (options.flutterwave) {
      if (!options.flutterwave.secretKey.includes('_TEST') && !live) {
        throw new Error('Live Flutterwave key used outside production. Set allowLiveKeys to allow it');
      }
      this.providers.set('FLUTTERWAVE', new FlutterwaveProvider(options.flutterwave.secretKey, timeoutMs));
    }

    const first = [...this.providers.keys()][0];
    if (!first) throw new Error('Configure at least one provider: paystack or flutterwave');
    this.defaultProvider = options.defaultProvider ?? first;
    if (!this.providers.has(this.defaultProvider)) {
      throw new Error(`Default provider ${this.defaultProvider} is not configured`);
    }
  }

  /** Starts a payment and returns the hosted checkout link. A reference is generated if you don't pass one. */
  initializePayment(input: InitializePaymentInput) {
    assertKobo(input.amount);
    if (input.amount <= 0) throw new Error('Amount must be greater than zero');
    return this.provider(input.provider).initializePayment({
      ...input,
      reference: input.reference ?? `pay_${randomUUID().replace(/-/g, '')}`,
      currency: input.currency ?? 'NGN',
    });
  }

  /** Fetches a payment from the provider. Always verify before giving value; never trust the redirect alone. */
  verifyPayment(reference: string, provider?: ProviderName) {
    return this.provider(provider).verifyPayment(reference);
  }

  /**
   * Charges a saved card without the customer present. Some providers settle this later, so a
   * `PENDING` result is normal: confirm with `verifyPayment` or a webhook before giving value.
   */
  chargeAuthorization(input: ChargeAuthorizationInput) {
    assertKobo(input.amount);
    if (input.amount <= 0) throw new Error('Amount must be greater than zero');
    return this.provider(input.provider).chargeAuthorization({
      ...input,
      reference: input.reference ?? `pay_${randomUUID().replace(/-/g, '')}`,
      currency: input.currency ?? 'NGN',
    });
  }

  /**
   * Refunds a payment in full, or partly when `amount` (kobo) is given. Never retried automatically:
   * providers don't deduplicate refunds, so a blind retry can refund twice.
   */
  refund(input: { reference: string; amount?: number; provider?: ProviderName }) {
    if (input.amount !== undefined) {
      assertKobo(input.amount);
      if (input.amount <= 0) throw new Error('Refund amount must be greater than zero');
    }
    return this.provider(input.provider).refund(input.reference, input.amount);
  }

  /** Pages through transaction history: `for await (const payment of payments.transactions({ from }))`. */
  transactions(query: TransactionQuery = {}) {
    return this.provider(query.provider).transactions(query);
  }

  /** Banks the provider supports, with that provider's own bank codes. */
  listBanks(provider?: ProviderName) {
    return this.provider(provider).listBanks();
  }

  /** Looks up the name on an account. Rejects anything that isn't a 10-digit account number before calling out. */
  resolveAccount(input: { accountNumber: string; bankCode: string; provider?: ProviderName }) {
    if (!/^\d{10}$/.test(input.accountNumber)) throw new Error('Account number must be 10 digits');
    return this.provider(input.provider).resolveAccount(input.accountNumber, input.bankCode);
  }

  private provider(name?: ProviderName) {
    const provider = this.providers.get(name ?? this.defaultProvider);
    if (!provider) throw new Error(`${name} is not configured`);
    return provider;
  }
}
