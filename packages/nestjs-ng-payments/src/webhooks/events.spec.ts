import { toPaymentEvent } from './events';

describe('toPaymentEvent', () => {
  it('reads the current Flutterwave format', () => {
    const event = toPaymentEvent('FLUTTERWAVE', {
      event: 'charge.completed', data: { id: 10, tx_ref: 'order_1', amount: 2300, currency: 'NGN', status: 'successful' },
    });
    expect(event).toMatchObject({ type: 'charge.succeeded', reference: 'order_1', amount: 230000, key: 'FLUTTERWAVE:charge.completed:10' });
  });

  it('reads the older flat Flutterwave format that v3 accounts still receive', () => {
    const event = toPaymentEvent('FLUTTERWAVE', {
      id: 10612900, txRef: 'order_2', flwRef: 'FLW-MOCK-1', amount: 2300, charged_amount: 2300,
      status: 'successful', currency: 'NGN', 'event.type': 'CARD_TRANSACTION',
    });
    expect(event).toMatchObject({
      type: 'charge.succeeded', name: 'CARD_TRANSACTION', reference: 'order_2', amount: 230000,
      key: 'FLUTTERWAVE:CARD_TRANSACTION:10612900',
    });

    const failed = toPaymentEvent('FLUTTERWAVE', { id: 2, txRef: 'order_3', amount: 10, status: 'failed', 'event.type': 'BANK_TRANSFER_TRANSACTION' });
    expect(failed.type).toBe('charge.failed');

    const transfer = toPaymentEvent('FLUTTERWAVE', {
      'event.type': 'Transfer', transfer: { id: 55, reference: 'payout_1', amount: 1500, currency: 'NGN', status: 'SUCCESSFUL' },
    });
    expect(transfer).toMatchObject({ type: 'transfer.succeeded', reference: 'payout_1', amount: 150000 });
  });

  it('never gives two different events the same once-only key', () => {
    const first = toPaymentEvent('FLUTTERWAVE', { 'event.type': 'CARD_TRANSACTION', txRef: 'a', amount: 1, status: 'successful' });
    const second = toPaymentEvent('FLUTTERWAVE', { 'event.type': 'CARD_TRANSACTION', txRef: 'b', amount: 1, status: 'successful' });
    const paystack = toPaymentEvent('PAYSTACK', { event: 'subscription.create', data: { subscription_code: 'SUB_1' } });
    expect(first.key).not.toBe(second.key);
    expect(paystack.key).toMatch(/^PAYSTACK:subscription\.create:[0-9a-f]{64}$/);
  });
  it('maps a Paystack refund webhook to the payment it belongs to', () => {
    const event = toPaymentEvent('PAYSTACK', {
      event: 'refund.pending',
      data: {
        id: 19152600, status: 'pending', transaction_reference: 'order_9', refund_reference: null,
        reference: 'rf_abc', amount: 60000, currency: 'NGN',
      },
    });
    expect(event).toMatchObject({ type: 'refund.pending', reference: 'order_9', amount: 60000, account: null });
    expect(toPaymentEvent('PAYSTACK', { event: 'refund.processed', data: { id: 1, transaction_reference: 'order_9' } }).type)
      .toBe('refund.processed');
  });
});
