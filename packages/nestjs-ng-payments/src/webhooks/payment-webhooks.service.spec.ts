import 'reflect-metadata';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import { OnPaymentEvent } from './on-payment-event.decorator';
import { PaymentWebhooksService } from './payment-webhooks.service';
import { PaymentEvent } from './payment-event';
import { PaymentsModule } from '../payments.module';
import { PaymentsService } from '../payments.service';

const secretKey = 'sk_test_webhooks';
const secretHash = 'flutterwave-secret-hash';

@Injectable()
class OrderHandlers {
  received: PaymentEvent[] = [];
  everything: PaymentEvent[] = [];
  failNext = false;

  @OnPaymentEvent('charge.succeeded')
  paid(event: PaymentEvent) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('database down');
    }
    this.received.push(event);
  }

  @OnPaymentEvent('*')
  audit(event: PaymentEvent) {
    this.everything.push(event);
  }
}

function paystack(body: unknown) {
  const raw = Buffer.from(JSON.stringify(body));
  return { raw, headers: { 'x-paystack-signature': createHmac('sha512', secretKey).update(raw).digest('hex') } };
}

describe('PaymentWebhooksService', () => {
  let webhooks: PaymentWebhooksService;
  let handlers: OrderHandlers;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PaymentsModule.forRoot({
          paystack: { secretKey },
          flutterwave: { secretKey: 'FLWSECK_TEST-x-X', secretHash },
          webhooks: { verifyWithApi: false },
        }),
      ],
      providers: [OrderHandlers],
    }).compile();
    await moduleRef.init();
    webhooks = moduleRef.get(PaymentWebhooksService);
    handlers = moduleRef.get(OrderHandlers);
  });

  const charge = { event: 'charge.success', data: { id: 501, reference: 'order_1', amount: 560050, currency: 'NGN', status: 'success' } };

  it('delivers a genuine Paystack charge once and skips the resend', async () => {
    const { raw, headers } = paystack(charge);
    expect(await webhooks.handle(raw, headers)).toEqual({ received: true, duplicate: false });
    expect(await webhooks.handle(raw, headers)).toEqual({ received: true, duplicate: true });

    expect(handlers.received).toHaveLength(1);
    expect(handlers.received[0]).toMatchObject({
      provider: 'PAYSTACK', type: 'charge.succeeded', name: 'charge.success',
      reference: 'order_1', amount: 560050, currency: 'NGN',
    });
  });

  it('rejects forged, tampered and unsigned webhooks', async () => {
    const { raw, headers } = paystack(charge);
    const tampered = Buffer.from(raw.toString().replace('560050', '999999999'));
    await expect(webhooks.handle(tampered, headers)).rejects.toThrow(UnauthorizedException);
    await expect(webhooks.handle(raw, { 'x-paystack-signature': 'f'.repeat(128) })).rejects.toThrow(UnauthorizedException);
    await expect(webhooks.handle(raw, {})).rejects.toThrow('no provider signature');
    await expect(webhooks.handle(raw, { 'verif-hash': 'wrong' })).rejects.toThrow(UnauthorizedException);
    await expect(webhooks.handle(undefined, headers)).rejects.toThrow('rawBody: true');
    expect(handlers.received).toHaveLength(0);
  });

  it('converts Flutterwave naira to kobo and maps its statuses', async () => {
    const body = { event: 'charge.completed', data: { id: 77, tx_ref: 'order_2', amount: 5600.5, currency: 'NGN', status: 'successful' } };
    await webhooks.handle(Buffer.from(JSON.stringify(body)), { 'verif-hash': secretHash });
    expect(handlers.received[0]).toMatchObject({ provider: 'FLUTTERWAVE', reference: 'order_2', amount: 560050 });

    const failed = { event: 'charge.completed', data: { id: 78, tx_ref: 'order_3', amount: 100, currency: 'NGN', status: 'failed' } };
    await webhooks.handle(Buffer.from(JSON.stringify(failed)), { 'verif-hash': secretHash });
    expect(handlers.everything.at(-1)).toMatchObject({ type: 'charge.failed', reference: 'order_3' });
  });

  it('lets the provider retry when a handler fails', async () => {
    const { raw, headers } = paystack(charge);
    handlers.failNext = true;
    await expect(webhooks.handle(raw, headers)).rejects.toThrow('database down');
    expect(await webhooks.handle(raw, headers)).toEqual({ received: true, duplicate: false });
    expect(handlers.received).toHaveLength(1);
  });

  it('passes events it does not map to catch-all handlers with the original payload', async () => {
    const { raw, headers } = paystack({ event: 'subscription.create', data: { id: 9, subscription_code: 'SUB_1' } });
    await webhooks.handle(raw, headers);
    expect(handlers.received).toHaveLength(0);
    expect(handlers.everything[0]).toMatchObject({ type: 'unhandled', name: 'subscription.create' });
    expect((handlers.everything[0].raw as any).data.subscription_code).toBe('SUB_1');
  });

  it('enforces the IP allowlist when one is set', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsModule.forRoot({ paystack: { secretKey }, webhooks: { verifyWithApi: false, allowedIps: ['1.2.3.4'] } })],
    }).compile();
    await moduleRef.init();
    const guarded = moduleRef.get(PaymentWebhooksService);
    const { raw, headers } = paystack(charge);
    await expect(guarded.handle(raw, headers, '9.9.9.9')).rejects.toThrow(UnauthorizedException);
    expect(await guarded.handle(raw, headers, '1.2.3.4')).toMatchObject({ received: true });
  });
  it('works out which merchant account signed a webhook', async () => {
    const vendorKey = 'sk_test_vendor_one';
    const moduleRef = await Test.createTestingModule({
      imports: [
        PaymentsModule.forRoot({
          paystack: { secretKey },
          accounts: { vendor_1: { paystack: { secretKey: vendorKey } } },
          webhooks: { verifyWithApi: false },
        }),
      ],
      providers: [OrderHandlers],
    }).compile();
    await moduleRef.init();
    const webhooks = moduleRef.get(PaymentWebhooksService);
    const handlers = moduleRef.get(OrderHandlers);

    const raw = Buffer.from(JSON.stringify(charge));
    const signed = (key: string) => ({ 'x-paystack-signature': createHmac('sha512', key).update(raw).digest('hex') });
    await webhooks.handle(raw, signed(vendorKey));
    await webhooks.handle(raw, signed(secretKey));
    await expect(webhooks.handle(raw, signed('sk_test_someone_else'))).rejects.toThrow(UnauthorizedException);

    expect(handlers.received.map((event) => event.account)).toEqual(['vendor_1', null]);
    expect(handlers.received[0].key).toBe('vendor_1:PAYSTACK:charge.success:501');
  });

  it('refuses mixed test and live keys, and points account-only setups to forAccount', async () => {
    await expect(Test.createTestingModule({
      imports: [PaymentsModule.forRoot({
        paystack: { secretKey: 'sk_test_x' }, flutterwave: { secretKey: 'FLWSECK-live-X' }, allowLiveKeys: true,
      })],
    }).compile()).rejects.toThrow('both be test keys or both be live keys');

    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsModule.forRoot({ accounts: { vendor_1: { paystack: { secretKey: 'sk_test_vendor' } } } })],
    }).compile();
    const payments = moduleRef.get(PaymentsService);
    expect(() => payments.listBanks()).toThrow('use forAccount');
    expect(payments.forAccount('vendor_1')).toBe(payments.forAccount('vendor_1'));
    expect(() => payments.forAccount('nope')).toThrow('not configured');
  });
});
