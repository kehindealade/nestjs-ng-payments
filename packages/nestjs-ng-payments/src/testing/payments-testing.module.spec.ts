import 'reflect-metadata';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FakePayments, PaymentsTestingModule, signWebhook } from './payments-testing.module';
import { PaymentsService } from '../payments.service';
import { PaymentWebhooksService } from '../webhooks/payment-webhooks.service';
import { OnPaymentEvent } from '../webhooks/on-payment-event.decorator';
import { PaymentEvent } from '../webhooks/payment-event';

@Injectable()
class Orders {
  paid: PaymentEvent[] = [];

  @OnPaymentEvent('charge.succeeded')
  markPaid(event: PaymentEvent) {
    this.paid.push(event);
  }
}

describe('payments with the testing module', () => {
  let payments: PaymentsService;
  let webhooks: PaymentWebhooksService;
  let fakes: FakePayments;
  let orders: Orders;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsTestingModule.forRoot()],
      providers: [Orders],
    }).compile();
    await moduleRef.init();
    payments = moduleRef.get(PaymentsService);
    webhooks = moduleRef.get(PaymentWebhooksService);
    fakes = moduleRef.get(FakePayments);
    orders = moduleRef.get(Orders);
  });

  const payout = { reference: 'payout_1', amount: 150000, accountNumber: '0690000032', bankCode: '044' };

  describe('transfers never pay twice', () => {
    it('sends once and returns the same transfer when called again with the reference', async () => {
      const first = await payments.transfer(payout);
      const again = await payments.transfer(payout);
      expect(first).toMatchObject({ status: 'SUCCEEDED', amount: 150000, reference: 'payout_1' });
      expect(again).toEqual(first);
      expect(fakes.paystack.transferCalls).toBe(1);
    });

    it('recovers a transfer that went out even though the response timed out', async () => {
      fakes.paystack.failNext('transfer', 'TIMEOUT', { applied: true });
      const transfer = await payments.transfer(payout);
      expect(transfer).toMatchObject({ status: 'SUCCEEDED', reference: 'payout_1' });
      expect(fakes.paystack.transferCalls).toBe(1);
      expect(fakes.paystack.transfers.size).toBe(1);
    });

    it('reports an unknown outcome instead of resending when nothing landed', async () => {
      fakes.paystack.failNext('transfer', 'TIMEOUT');
      await expect(payments.transfer(payout)).rejects.toMatchObject({ code: 'TIMEOUT', message: expect.stringContaining('unknown') });
      expect(fakes.paystack.transferCalls).toBe(1);
      expect(await payments.getTransfer('payout_1')).toBeNull();
    });

    it('does not poll or retry a plain rejection', async () => {
      fakes.paystack.failNext('transfer', 'REQUEST_REJECTED');
      await expect(payments.transfer(payout)).rejects.toMatchObject({ code: 'REQUEST_REJECTED' });
      expect(fakes.paystack.transferCalls).toBe(1);
    });

    it('rejects transfers without a reference, with a bad account number or fractional kobo', async () => {
      await expect(payments.transfer({ ...payout, reference: '' })).rejects.toThrow('reference is required');
      await expect(payments.transfer({ ...payout, accountNumber: '123' })).rejects.toThrow('10 digits');
      await expect(payments.transfer({ ...payout, amount: 10.5 })).rejects.toThrow('whole kobo');
      expect(fakes.paystack.transferCalls).toBe(0);
    });
  });

  it('only marks an order paid once the provider confirms it, however many webhooks arrive', async () => {
    const { reference } = await payments.initializePayment({ email: 'buyer@example.com', amount: 560050 });
    const webhook = signWebhook('PAYSTACK', { event: 'charge.success', data: { id: 1, reference, amount: 560050 } });

    await expect(webhooks.handle(webhook.rawBody, webhook.headers)).rejects.toMatchObject({ status: 503 });
    expect(orders.paid).toHaveLength(0);

    fakes.paystack.completePayment(reference);
    const retried = signWebhook('PAYSTACK', { event: 'charge.success', data: { id: 2, reference, amount: 560050 } });
    await webhooks.handle(retried.rawBody, retried.headers);
    await webhooks.handle(retried.rawBody, retried.headers);
    expect(orders.paid).toHaveLength(1);
    expect(orders.paid[0]).toMatchObject({ reference, amount: 560050, payment: { status: 'SUCCEEDED' } });
  });

  it('refunds within the paid amount and charges saved cards on the fake', async () => {
    const { reference } = await payments.initializePayment({ provider: 'FLUTTERWAVE', email: 'b@example.com', amount: 300000 });
    const paid = fakes.flutterwave.completePayment(reference);
    await payments.refund({ provider: 'FLUTTERWAVE', reference, amount: 200000 });
    await expect(payments.refund({ provider: 'FLUTTERWAVE', reference, amount: 200000 })).rejects.toMatchObject({ code: 'REQUEST_REJECTED' });

    const repeat = await payments.chargeAuthorization({
      provider: 'FLUTTERWAVE', authorizationCode: paid.authorization!.code, email: 'b@example.com', amount: 50000,
    });
    expect(repeat.status).toBe('SUCCEEDED');
  });
});
