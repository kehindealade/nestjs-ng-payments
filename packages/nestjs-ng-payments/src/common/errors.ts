import { ProviderName } from '../payments.types';

/** What kind of failure a provider call ended in. `TIMEOUT` on a write means the outcome is unknown: check before retrying. */
export type PaymentsErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'NOT_FOUND'
  | 'REQUEST_REJECTED'
  | 'RATE_LIMITED'
  | 'PROVIDER_UNAVAILABLE'
  | 'TIMEOUT';

/** Thrown for every failed provider call. Never contains your secret key. `details.reference` is set on failed card charges. */
export class PaymentsError extends Error {
  constructor(
    readonly code: PaymentsErrorCode,
    readonly provider: ProviderName,
    message: string,
    readonly details: { status?: number; providerCode?: string; response?: unknown; cause?: unknown; reference?: string } = {},
  ) {
    super(message, { cause: details.cause });
    this.name = 'PaymentsError';
  }
}
