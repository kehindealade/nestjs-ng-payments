import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { existsSync, readFileSync } from 'fs';
import { parseEnv } from 'util';
import { createCipheriv, createHmac, randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import {
  NIGERIAN_BANKS, OnPaymentEvent, PaymentEvent, PaymentsError, PaymentsModule, PaymentsService, PaymentWebhooksService,
} from '../src';

if (existsSync('../../.env')) Object.assign(process.env, parseEnv(readFileSync('../../.env', 'utf8')));
const configured = Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.FLUTTERWAVE_SECRET_KEY);

async function chargePaystackTestCard(reference: string, amount: number) {
  const response = await fetch('https://api.paystack.co/charge', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'sandbox@example.com', amount, reference,
      card: { number: '4084084084084081', cvv: '408', expiry_month: '12', expiry_year: '30' },
    }),
  });
  expect(response.ok).toBe(true);
}

async function payWithFlutterwaveTestCard(reference: string, naira: string) {
  const call = async (path: string, body: unknown) => {
    const response = await fetch(`https://api.flutterwave.com/v3${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return response.json();
  };
  const encrypt = (payload: unknown) => {
    const cipher = createCipheriv('des-ede3', Buffer.from(process.env.FLUTTERWAVE_ENCRYPTION_KEY!), null);
    return Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]).toString('base64');
  };
  const card = {
    card_number: '5531886652142950', cvv: '564', expiry_month: '09', expiry_year: '32', currency: 'NGN',
    amount: naira, email: 'sandbox@example.com', tx_ref: reference, redirect_url: 'https://example.com/done',
    authorization: { mode: 'pin', pin: '3310' },
  };
  const charge = await call('/charges?type=card', { client: encrypt(card) });
  await call('/validate-charge', { otp: '12345', flw_ref: charge.data.flw_ref, type: 'card' });
}

(configured ? describe : describe.skip)('payments against the provider sandboxes', () => {
  let payments: PaymentsService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PaymentsModule.forRootAsync({
          useFactory: () => ({
            paystack: { secretKey: process.env.PAYSTACK_SECRET_KEY! },
            flutterwave: { secretKey: process.env.FLUTTERWAVE_SECRET_KEY! },
          }),
        }),
      ],
    }).compile();
    payments = moduleRef.get(PaymentsService);
  });

  it('starts a Paystack payment and reports it abandoned until the customer pays', async () => {
    const started = await payments.initializePayment({ email: 'sandbox@example.com', amount: 560050 });
    expect(started.checkoutUrl).toMatch(/^https:\/\/checkout\.paystack\.com\//);
    expect(started.reference).toMatch(/^pay_/);

    const payment = await payments.verifyPayment(started.reference);
    expect(payment).toMatchObject({ provider: 'PAYSTACK', status: 'ABANDONED', amount: 560050, currency: 'NGN' });
  });

  it('verifies a successful Paystack card payment and returns a reusable authorization', async () => {
    const reference = `test_${randomUUID()}`;
    await chargePaystackTestCard(reference, 250000);

    const payment = await payments.verifyPayment(reference, 'PAYSTACK');
    expect(payment).toMatchObject({ status: 'SUCCEEDED', amount: 250000, channel: 'card' });
    expect(payment.paidAt).toBeInstanceOf(Date);
    expect(payment.authorization).toMatchObject({ code: expect.stringMatching(/^AUTH_/), last4: '4081' });
  });

  it('starts a Flutterwave payment with the amount converted to naira', async () => {
    await expect(payments.initializePayment({ provider: 'FLUTTERWAVE', email: 'sandbox@example.com', amount: 560050 }))
      .rejects.toThrow('callbackUrl');
    const started = await payments.initializePayment({
      provider: 'FLUTTERWAVE', email: 'sandbox@example.com', amount: 560050, callbackUrl: 'https://example.com/done',
    });
    expect(started.checkoutUrl).toMatch(/^https:\/\//);
    await expect(payments.verifyPayment(started.reference, 'FLUTTERWAVE')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('charges a saved Paystack card, refunds part of it and finds it in the history', async () => {
    const first = `test_${randomUUID()}`;
    await chargePaystackTestCard(first, 300000);
    const { authorization } = await payments.verifyPayment(first, 'PAYSTACK');

    const repeat = await payments.chargeAuthorization({
      provider: 'PAYSTACK', authorizationCode: authorization!.code, email: 'sandbox@example.com', amount: 120000,
    });
    expect(repeat).toMatchObject({ status: 'SUCCEEDED', amount: 120000 });

    const refund = await payments.refund({ provider: 'PAYSTACK', reference: first, amount: 100000 });
    expect(refund).toMatchObject({ status: 'PENDING', amount: 100000, transactionReference: first });
    await expect(payments.refund({ provider: 'PAYSTACK', reference: first, amount: 900000 }))
      .rejects.toMatchObject({ code: 'REQUEST_REJECTED' });

    const references: string[] = [];
    for await (const payment of payments.transactions({ provider: 'PAYSTACK', from: new Date(Date.now() - 3600000) })) {
      references.push(payment.reference);
      if (references.includes(first) && references.includes(repeat.reference)) break;
    }
    expect(references).toEqual(expect.arrayContaining([first, repeat.reference]));
  });

  it('verifies a Flutterwave card payment and charges the saved card again', async () => {
    const reference = `test_${randomUUID()}`;
    await payWithFlutterwaveTestCard(reference, '2500');

    const payment = await payments.verifyPayment(reference, 'FLUTTERWAVE');
    expect(payment).toMatchObject({ status: 'SUCCEEDED', amount: 250000, channel: 'card' });
    expect(payment.authorization?.code).toMatch(/^flw-/);

    const repeat = await payments.chargeAuthorization({
      provider: 'FLUTTERWAVE', authorizationCode: payment.authorization!.code, email: payment.customerEmail!,
      amount: 120000, callbackUrl: 'https://example.com/done',
    });
    expect(['PENDING', 'SUCCEEDED']).toContain(repeat.status);
    expect(repeat.amount).toBe(120000);

    await expect(payments.refund({ provider: 'FLUTTERWAVE', reference, amount: 9000000 }))
      .rejects.toMatchObject({ code: 'REQUEST_REJECTED' });
  });

  it('reports unknown references as NOT_FOUND on both providers', async () => {
    for (const provider of ['PAYSTACK', 'FLUTTERWAVE'] as const) {
      const error = await payments.verifyPayment(`missing_${randomUUID()}`, provider).catch((e) => e);
      expect(error).toBeInstanceOf(PaymentsError);
      expect(error).toMatchObject({ code: 'NOT_FOUND', provider });
    }
  });

  it('lists banks from both providers with each provider\'s own codes', async () => {
    const paystack = await payments.listBanks('PAYSTACK');
    const flutterwave = await payments.listBanks('FLUTTERWAVE');
    expect(paystack.find((bank) => bank.name === 'Kuda Bank')?.code).toBe('50211');
    expect(flutterwave.find((bank) => bank.name === 'Kuda')?.code).toBe('090267');
  });

  it('keeps the bank table in step with both providers\' live bank lists', async () => {
    const live = { PAYSTACK: await payments.listBanks('PAYSTACK'), FLUTTERWAVE: await payments.listBanks('FLUTTERWAVE') };
    const ignored = new Set(['bank', 'plc', 'limited', 'ltd', 'nigeria', 'microfinance', 'mfb', 'mfbank', 'of', 'for', 'the']);
    const words = (name: string) => name.toLowerCase().replace(/[^a-z ]/g, ' ').split(' ').filter((w) => w.length > 1 && !ignored.has(w));
    const sameBank = (ours: string, theirs: string) =>
      /gtbank/i.test(theirs) && /guaranty/i.test(ours) || words(ours).some((word) => words(theirs).some((other) => other.startsWith(word) || word.startsWith(other)));

    for (const bank of NIGERIAN_BANKS) {
      for (const provider of ['PAYSTACK', 'FLUTTERWAVE'] as const) {
        const code = provider === 'PAYSTACK' ? bank.paystack : bank.flutterwave;
        const listed = live[provider].filter((item) => item.code === code);
        expect({ bank: bank.id, provider, listed: listed.some((item) => sameBank(bank.name, item.name)) })
          .toEqual({ bank: bank.id, provider, listed: true });
      }
    }
  });

  it('resolves the Flutterwave test account and rejects a bad one', async () => {
    const account = await payments.resolveAccount({ provider: 'FLUTTERWAVE', accountNumber: '0690000032', bankCode: '044' });
    expect(account.accountName).toBe('Pastor Bright');
    await expect(payments.resolveAccount({ provider: 'FLUTTERWAVE', accountNumber: '0000000000', bankCode: '044' }))
      .rejects.toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(() => payments.resolveAccount({ accountNumber: '123', bankCode: '044' })).toThrow('10 digits');
  });

  it('trusts the API over the webhook: a signed but false success is not delivered as paid', async () => {
    @Injectable()
    class Paid {
      events: PaymentEvent[] = [];
      @OnPaymentEvent('charge.succeeded')
      handle(event: PaymentEvent) {
        this.events.push(event);
      }
    }
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsModule.forRoot({ paystack: { secretKey: process.env.PAYSTACK_SECRET_KEY! } })],
      providers: [Paid],
    }).compile();
    await moduleRef.init();
    const webhooks = moduleRef.get(PaymentWebhooksService);
    const paid = moduleRef.get(Paid);
    const sign = (body: unknown) => {
      const raw = Buffer.from(JSON.stringify(body));
      return [raw, { 'x-paystack-signature': createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(raw).digest('hex') }] as const;
    };

    const unpaid = await payments.initializePayment({ provider: 'PAYSTACK', email: 'sandbox@example.com', amount: 50000 });
    await expect(webhooks.handle(...sign({ event: 'charge.success', data: { id: 1, reference: unpaid.reference, amount: 50000 } })))
      .rejects.toMatchObject({ status: 503 });
    expect(paid.events).toHaveLength(0);

    const reference = `test_${randomUUID()}`;
    await chargePaystackTestCard(reference, 70000);
    await webhooks.handle(...sign({ event: 'charge.success', data: { id: 2, reference, amount: 999999 } }));
    expect(paid.events).toHaveLength(1);
    expect(paid.events[0]).toMatchObject({ reference, amount: 70000, payment: { status: 'SUCCEEDED' } });
  });

  it('looks transfers up by reference and surfaces the sandbox payout restrictions as rejections', async () => {
    for (const provider of ['PAYSTACK', 'FLUTTERWAVE'] as const) {
      expect(await payments.getTransfer(`missing_${randomUUID()}`, provider)).toBeNull();
    }

    const flutterwave = await payments.transfer({
      provider: 'FLUTTERWAVE', reference: `trf_${randomUUID()}`, amount: 150000, accountNumber: '0690000032', bankCode: '044',
    }).catch((error) => error);
    expect(flutterwave).toMatchObject({ code: 'REQUEST_REJECTED', message: expect.stringContaining('not enabled to make transfers') });

    const paystack = await payments.transfer({
      provider: 'PAYSTACK', reference: `trf_${randomUUID()}`, amount: 150000, accountNumber: '0690000032', bankCode: '044',
    }).catch((error) => error);
    expect(paystack).toBeInstanceOf(PaymentsError);
    expect(paystack.code).toBe('REQUEST_REJECTED');
  });

  it('turns a bad key into INVALID_CREDENTIALS', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentsModule.forRoot({ flutterwave: { secretKey: 'FLWSECK_TEST-wrong-X' } })],
    }).compile();
    await expect(moduleRef.get(PaymentsService).listBanks()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('refuses live keys outside production', async () => {
    await expect(
      Test.createTestingModule({ imports: [PaymentsModule.forRoot({ paystack: { secretKey: 'sk_live_x' } })] }).compile(),
    ).rejects.toThrow('Live Paystack key');
  });
});
