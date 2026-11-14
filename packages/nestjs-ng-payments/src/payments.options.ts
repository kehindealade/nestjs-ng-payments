import { ModuleMetadata } from '@nestjs/common';
import { ProviderName } from './types';

export const PAYMENTS_OPTIONS = Symbol('PAYMENTS_OPTIONS');

/** Provider keys and behaviour. Configure at least one provider. */
export interface PaymentsModuleOptions {
  paystack?: { secretKey: string };
  flutterwave?: { secretKey: string; secretHash?: string };
  /** Used when a call doesn't name a provider. Defaults to the first one configured. */
  defaultProvider?: ProviderName;
  /** Per-request timeout. Defaults to 15000. */
  timeoutMs?: number;
  /** Live keys are refused outside NODE_ENV=production unless this is true. */
  allowLiveKeys?: boolean;
}

/** Options from a factory, e.g. read from ConfigService. */
export interface PaymentsModuleAsyncOptions {
  imports?: ModuleMetadata['imports'];
  inject?: Array<string | symbol | Function>;
  useFactory: (...args: any[]) => PaymentsModuleOptions | Promise<PaymentsModuleOptions>;
}
