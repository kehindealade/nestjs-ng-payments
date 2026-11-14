import { toKobo } from '../money';
import { PaymentEvent, PaymentEventType, ProviderName } from '../types';

interface WebhookBody {
  event?: string;
  data?: Record<string, any>;
}

const paystackTypes: Record<string, PaymentEventType> = {
  'charge.success': 'charge.succeeded',
  'transfer.success': 'transfer.succeeded',
  'transfer.failed': 'transfer.failed',
  'transfer.reversed': 'transfer.reversed',
};

function flutterwaveType(name: string, status: string) {
  if (name === 'charge.completed') {
    if (status === 'successful') return 'charge.succeeded';
    if (status === 'failed') return 'charge.failed';
  }
  if (name === 'transfer.completed') {
    if (status === 'SUCCESSFUL') return 'transfer.succeeded';
    if (status === 'FAILED') return 'transfer.failed';
  }
  return 'unhandled';
}

/** Turns a provider's webhook body into a PaymentEvent. Amounts become kobo. */
export function toPaymentEvent(provider: ProviderName, body: WebhookBody): PaymentEvent {
  const name = body.event ?? 'unknown';
  const data = body.data ?? {};
  const id = data.id ?? data.reference ?? data.tx_ref ?? 'none';

  if (provider === 'PAYSTACK') {
    return {
      key: `PAYSTACK:${name}:${id}`,
      provider, name,
      type: paystackTypes[name] ?? 'unhandled',
      reference: data.reference ?? null,
      amount: Number.isSafeInteger(data.amount) ? data.amount : null,
      currency: data.currency ?? null,
      payment: null,
      raw: body,
    };
  }

  return {
    key: `FLUTTERWAVE:${name}:${id}`,
    provider, name,
    type: flutterwaveType(name, String(data.status ?? '')),
    reference: data.tx_ref ?? data.reference ?? null,
    amount: data.amount === undefined || data.amount === null ? null : toKobo(data.amount),
    currency: data.currency ?? null,
    payment: null,
    raw: body,
  };
}
