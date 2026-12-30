import { ModuleMetadata } from '@nestjs/common';
import { ProviderName } from './payments.types';
import { PaymentProvider } from './providers/payment-provider';
import { WebhookStore } from './webhooks/webhook-store';

export const PAYMENTS_OPTIONS = Symbol('PAYMENTS_OPTIONS');

/** Keys for one merchant account. */
export interface PaymentsAccountKeys {
  paystack?: { secretKey: string };
  flutterwave?: { secretKey: string; secretHash?: string };
}

/** Provider keys and behaviour. Configure at least one provider, here or under `accounts`. */
export interface PaymentsModuleOptions extends PaymentsAccountKeys {
  /** Extra merchant accounts by id, e.g. one per vendor on a marketplace. Use them with `payments.forAccount(id)`. */
  accounts?: Record<string, PaymentsAccountKeys>;
  /** Used when a call doesn't name a provider. Defaults to the first one configured. */
  defaultProvider?: ProviderName;
  /** Per-request timeout. Defaults to 15000. */
  timeoutMs?: number;
  /** Extra or replacement provider implementations, e.g. the fake from PaymentsTestingModule. */
  providers?: PaymentProvider[];
  /** Base wait between status checks after a transfer times out. Defaults to 2000. */
  transferPollMs?: number;
  /** Live keys are refused outside NODE_ENV=production unless this is true. */
  allowLiveKeys?: boolean;
  webhooks?: {
    /** Where handled event keys are kept. Defaults to in-memory; use RedisWebhookStore with several instances. */
    store?: WebhookStore;
    /** Re-check charges and transfers with the provider's API before dispatching. Defaults to true. */
    verifyWithApi?: boolean;
    /** Only accept webhooks from these IPs when set. */
    allowedIps?: string[];
  };
}

/** Options from a factory, e.g. read from ConfigService. */
export interface PaymentsModuleAsyncOptions {
  imports?: ModuleMetadata['imports'];
  inject?: Array<string | symbol | Function>;
  useFactory: (...args: any[]) => PaymentsModuleOptions | Promise<PaymentsModuleOptions>;
}
