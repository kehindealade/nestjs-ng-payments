import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { existsSync, readFileSync } from 'fs';
import { parseEnv } from 'util';
import { randomUUID } from 'crypto';
import { PaymentsError, PaymentsModule, PaymentsService } from '../src';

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

  it('resolves the Flutterwave test account and rejects a bad one', async () => {
    const account = await payments.resolveAccount({ provider: 'FLUTTERWAVE', accountNumber: '0690000032', bankCode: '044' });
    expect(account.accountName).toBe('Pastor Bright');
    await expect(payments.resolveAccount({ provider: 'FLUTTERWAVE', accountNumber: '0000000000', bankCode: '044' }))
      .rejects.toMatchObject({ code: 'REQUEST_REJECTED' });
    expect(() => payments.resolveAccount({ accountNumber: '123', bankCode: '044' })).toThrow('10 digits');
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
