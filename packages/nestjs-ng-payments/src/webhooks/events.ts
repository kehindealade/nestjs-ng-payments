import { createHash } from 'crypto';
import { PaymentEvent, PaymentEventType } from './payment-event';
import { toKobo } from '../common/money';
import { ProviderName } from '../payments.types';

type WebhookBody = Record<string, any>;

const paystackTypes: Record<string, PaymentEventType> = {
  'charge.success': 'charge.succeeded',
  'transfer.success': 'transfer.succeeded',
  'transfer.failed': 'transfer.failed',
  'transfer.reversed': 'transfer.reversed',
  'refund.pending': 'refund.pending',
  'refund.processing': 'refund.pending',
  'refund.processed': 'refund.processed',
  'refund.failed': 'refund.failed',
};

function flutterwaveType(kind: 'charge' | 'transfer' | null, status: string): PaymentEventType {
  if (kind === 'charge' && status === 'successful') return 'charge.succeeded';
  if (kind === 'charge' && status === 'failed') return 'charge.failed';
  if (kind === 'transfer' && status === 'SUCCESSFUL') return 'transfer.succeeded';
  if (kind === 'transfer' && status === 'FAILED') return 'transfer.failed';
  return 'unhandled';
}

function flutterwaveFields(body: WebhookBody) {
  if (body.event) {
    const kind = body.event === 'charge.completed' ? 'charge' : body.event === 'transfer.completed' ? 'transfer' : null;
    return { name: String(body.event), kind, data: body.data ?? {} } as const;
  }
  const legacyType = String(body['event.type'] ?? 'unknown');
  if (body.transfer) return { name: legacyType, kind: 'transfer', data: body.transfer } as const;
  return { name: legacyType, kind: legacyType.endsWith('_TRANSACTION') ? 'charge' : null, data: body } as const;
}

/**
 * Turns a provider's webhook body into a PaymentEvent. Amounts become kobo. Understands both Flutterwave
 * formats: `{ event, data }` and the older flat one with `event.type`.
 */
export function toPaymentEvent(provider: ProviderName, body: WebhookBody): PaymentEvent {
  const fingerprint = () => createHash('sha256').update(JSON.stringify(body)).digest('hex');

  if (provider === 'PAYSTACK') {
    const name = String(body.event ?? 'unknown');
    const data = body.data ?? {};
    return {
      key: `PAYSTACK:${name}:${data.id ?? fingerprint()}`,
      provider, name, account: null,
      type: paystackTypes[name] ?? 'unhandled',
      reference: (name.startsWith('refund.') ? data.transaction_reference : data.reference) ?? null,
      amount: Number.isSafeInteger(data.amount) ? data.amount : null,
      currency: data.currency ?? null,
      payment: null, transfer: null,
      raw: body,
    };
  }

  const { name, kind, data } = flutterwaveFields(body);
  return {
    key: `FLUTTERWAVE:${name}:${data.id ?? fingerprint()}`,
    provider, name, account: null,
    type: flutterwaveType(kind, String(data.status ?? '')),
    reference: data.tx_ref ?? data.txRef ?? data.reference ?? null,
    amount: data.amount === undefined || data.amount === null ? null : toKobo(data.amount),
    currency: data.currency ?? null,
    payment: null, transfer: null,
    raw: body,
  };
}
