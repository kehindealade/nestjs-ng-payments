import { Payment, ProviderName } from '../payments.types';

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
