import { Payment, ProviderName, Transfer } from '../payments.types';

/** Normalised webhook event types. Events this package doesn't map yet arrive as `unhandled` with the original payload. */
export type PaymentEventType =
  | 'charge.succeeded'
  | 'charge.failed'
  | 'transfer.succeeded'
  | 'transfer.failed'
  | 'transfer.reversed'
  | 'refund.pending'
  | 'refund.processed'
  | 'refund.failed'
  | 'unhandled';

/**
 * A verified webhook event. `name` is the provider's own event name, `amount` is kobo. For refunds, `reference` is
 * the payment that was refunded. `account` is the merchant account whose secret signed it, null for the default keys.
 * `payment` or `transfer` is set when the event was re-checked against the provider's API.
 */
export interface PaymentEvent {
  key: string;
  provider: ProviderName;
  account: string | null;
  type: PaymentEventType;
  name: string;
  reference: string | null;
  amount: number | null;
  currency: string | null;
  payment: Payment | null;
  transfer: Transfer | null;
  raw: unknown;
}
