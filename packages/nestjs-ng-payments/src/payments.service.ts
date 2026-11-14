import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PAYMENTS_OPTIONS, PaymentsModuleOptions } from './payments.options';
import { PaystackProvider } from './providers/paystack.provider';
import { FlutterwaveProvider } from './providers/flutterwave.provider';
import { PaymentsError } from './common/errors';
import { assertKobo } from './common/money';
import {
  ChargeAuthorizationInput, InitializePaymentInput, ProviderName, TransactionQuery, TransferInput,
} from './payments.types';
import { PaymentProvider } from './providers/payment-provider';

/** One API over every configured provider. Amounts in and out are kobo. */
@Injectable()
export class PaymentsService {
  private readonly providers = new Map<ProviderName, PaymentProvider>();
  private readonly accounts = new Map<string, PaymentsService>();
  private readonly defaultProvider: ProviderName | undefined;
  private readonly transferPollMs: number;

  constructor(@Inject(PAYMENTS_OPTIONS) private readonly options: PaymentsModuleOptions) {
    const timeoutMs = options.timeoutMs ?? 15000;
    this.transferPollMs = options.transferPollMs ?? 2000;
    const live = process.env.NODE_ENV === 'production' || options.allowLiveKeys;
    if (options.paystack && options.flutterwave
      && options.paystack.secretKey.startsWith('sk_test_') !== options.flutterwave.secretKey.includes('_TEST')) {
      throw new Error('Paystack and Flutterwave keys must both be test keys or both be live keys');
    }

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

    for (const provider of options.providers ?? []) this.providers.set(provider.name, provider);

    const first = [...this.providers.keys()][0];
    if (!first && !options.accounts) throw new Error('Configure at least one provider: paystack or flutterwave');
    this.defaultProvider = options.defaultProvider ?? first;
    if (first && this.defaultProvider && !this.providers.has(this.defaultProvider)) {
      throw new Error(`Default provider ${this.defaultProvider} is not configured`);
    }
  }

  /** The same API with one merchant account's keys from the `accounts` option. */
  forAccount(id: string): PaymentsService {
    const keys = this.options.accounts?.[id];
    if (!keys) throw new Error(`Payment account ${id} is not configured`);
    let service = this.accounts.get(id);
    if (!service) {
      const preferred = this.options.defaultProvider;
      const hasPreferred = preferred === 'PAYSTACK' ? keys.paystack : preferred === 'FLUTTERWAVE' ? keys.flutterwave : undefined;
      service = new PaymentsService({
        ...this.options, paystack: keys.paystack, flutterwave: keys.flutterwave,
        accounts: undefined, providers: undefined, defaultProvider: hasPreferred ? preferred : undefined,
      });
      this.accounts.set(id, service);
    }
    return service;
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

  /**
   * Sends money to a bank account, at most once per reference. If the reference already went out, that
   * transfer is returned instead of sending again. If the send times out, the reference is polled; if the
   * outcome is still unknown a TIMEOUT error is thrown: check later with getTransfer, never resend under a new reference.
   */
  async transfer(input: TransferInput) {
    assertKobo(input.amount);
    if (input.amount <= 0) throw new Error('Amount must be greater than zero');
    if (!input.reference) throw new Error('A reference is required so the transfer can never be sent twice');
    if (!/^\d{10}$/.test(input.accountNumber)) throw new Error('Account number must be 10 digits');

    const provider = this.provider(input.provider);
    const existing = await provider.findTransfer(input.reference);
    if (existing) return existing;

    try {
      return await provider.transfer({ ...input, currency: input.currency ?? 'NGN' });
    } catch (error) {
      const unknownOutcome = error instanceof PaymentsError && ['TIMEOUT', 'PROVIDER_UNAVAILABLE'].includes(error.code);
      if (!unknownOutcome) throw error;
      for (let attempt = 1; attempt <= 3; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, this.transferPollMs * attempt));
        const landed = await provider.findTransfer(input.reference).catch(() => null);
        if (landed) return landed;
      }
      throw new PaymentsError('TIMEOUT', provider.name, `Transfer ${input.reference} outcome is unknown; check it with getTransfer`, {
        cause: error,
      });
    }
  }

  /** Looks up a transfer by your reference. Returns null if the provider has no transfer with that reference. */
  getTransfer(reference: string, provider?: ProviderName) {
    return this.provider(provider).findTransfer(reference);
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
    const resolved = name ?? this.defaultProvider;
    if (!resolved) throw new Error('No default keys configured: use forAccount(id)');
    const provider = this.providers.get(resolved);
    if (!provider) throw new Error(`${resolved} is not configured`);
    return provider;
  }
}
