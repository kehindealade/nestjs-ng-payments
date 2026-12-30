import 'reflect-metadata';
import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac, randomBytes, randomInt } from 'crypto';
import { inspect } from 'util';
import { PaymentsError } from './common/errors';
import { toKobo, toNaira } from './common/money';
import { PaymentsModule } from './payments.module';
import { PaymentsModuleOptions } from './payments.options';
import { PaymentsService } from './payments.service';
import { Transfer, TransferInput } from './payments.types';
import { PaymentProvider } from './providers/payment-provider';
import { FakePayments, PaymentsTestingModule, signWebhook } from './testing';
import { OnPaymentEvent } from './webhooks/on-payment-event.decorator';
import { PaymentEvent } from './webhooks/payment-event';
import { PaymentWebhooksService } from './webhooks/payment-webhooks.service';
import { verifyPaystackSignature } from './webhooks/signatures';
import { MemoryWebhookStore } from './webhooks/webhook-store';

const paystackKey = 'sk_test_do_not_leak_me';
const flutterwaveKey = 'FLWSECK_TEST-do-not-leak-me-X';
const payout = { reference: 'payout_1', amount: 150000, accountNumber: '0690000032', bankCode: '044' };

@Injectable()
class Handlers {
  events: PaymentEvent[] = [];
  before: () => unknown = () => undefined;

  @OnPaymentEvent('*')
  async handle(event: PaymentEvent) {
    await this.before();
    this.events.push(event);
  }
}

async function build(options: Partial<PaymentsModuleOptions> = {}, extraProviders: any[] = []) {
  const moduleRef = await Test.createTestingModule({
    imports: [PaymentsModule.forRoot({
      paystack: { secretKey: paystackKey }, flutterwave: { secretKey: flutterwaveKey, secretHash: 'hash' },
      transferPollMs: 1, ...options,
    })],
    providers: [Handlers, ...extraProviders],
  }).compile();
  await moduleRef.init();
  return {
    payments: moduleRef.get(PaymentsService), webhooks: moduleRef.get(PaymentWebhooksService), handlers: moduleRef.get(Handlers),
  };
}

async function buildFake(webhooks: PaymentsModuleOptions['webhooks'] = {}) {
  const moduleRef = await Test.createTestingModule({
    imports: [PaymentsTestingModule.forRoot({ webhooks })], providers: [Handlers],
  }).compile();
  await moduleRef.init();
  return {
    payments: moduleRef.get(PaymentsService), webhooks: moduleRef.get(PaymentWebhooksService),
    handlers: moduleRef.get(Handlers), fakes: moduleRef.get(FakePayments),
  };
}

function mockProviderApi(respond: (method: string, url: string, body: any) => Response) {
  const calls: Array<{ method: string; url: string }> = [];
  jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
    calls.push({ method: init!.method!, url: String(url) });
    return respond(init!.method!, String(url), init!.body ? JSON.parse(String(init!.body)) : undefined);
  });
  return calls;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  jest.restoreAllMocks();
});

describe('money cannot leave twice or go missing', () => {
  it('returns the transfer that went out when two workers send the same reference at once', async () => {
    const sent = new Map<string, any>();
    let posts = 0;
    let lookups = 0;
    mockProviderApi((method, url, body) => {
      if (url.includes('/transfer/verify/')) {
        const found = lookups++ < 2 ? undefined : sent.get('payout_1');
        return found ? json(200, { status: true, data: found }) : json(404, { status: false, message: 'Transfer not found' });
      }
      if (url.endsWith('/transferrecipient')) return json(200, { status: true, data: { recipient_code: 'RCP_1' } });
      if (sent.has(body.reference)) return json(400, { status: false, message: 'Please provide a unique reference.' });
      posts++;
      sent.set(body.reference, { id: 1, reference: body.reference, status: 'success', amount: body.amount, currency: 'NGN' });
      return json(200, { status: true, data: sent.get(body.reference) });
    });
    const { payments } = await build();
    const results = await Promise.all([payments.transfer(payout), payments.transfer(payout)]);
    expect(posts).toBe(1);
    expect(results.map((transfer) => transfer.status)).toEqual(['SUCCEEDED', 'SUCCEEDED']);
  });

  it('looks a transfer up when the provider accepted it but its reply was cut off', async () => {
    let sent = false;
    mockProviderApi((method, url) => {
      if (url.includes('/transfer/verify/')) {
        return sent
          ? json(200, { status: true, data: { id: 1, reference: 'payout_1', status: 'success', amount: 150000, currency: 'NGN' } })
          : json(404, { status: false, message: 'Transfer not found' });
      }
      if (url.endsWith('/transferrecipient')) return json(200, { status: true, data: { recipient_code: 'RCP_1' } });
      sent = true;
      return new Response('{"status":true,"da', { status: 200 });
    });
    const { payments } = await build();
    await expect(payments.transfer(payout)).resolves.toMatchObject({ status: 'SUCCEEDED', reference: 'payout_1' });
  });

  it('reports a cut-off refund reply as an unknown outcome, not a crash, and does not send it again', async () => {
    const calls = mockProviderApi(() => new Response('{"status":true,"da', { status: 200 }));
    const { payments } = await build();
    await expect(payments.refund({ reference: 'order_1' })).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(calls).toHaveLength(1);
  });

  it('keeps looking after a duplicate reference rejection when the provider is slow to list the transfer', async () => {
    let lookups = 0;
    mockProviderApi((method, url) => {
      if (url.includes('/transfer/verify/')) {
        return ++lookups > 3
          ? json(200, { status: true, data: { id: 1, reference: 'payout_1', status: 'success', amount: 150000, currency: 'NGN' } })
          : json(404, { status: false, message: 'Transfer not found' });
      }
      if (url.endsWith('/transferrecipient')) return json(200, { status: true, data: { recipient_code: 'RCP_1' } });
      return json(400, { status: false, message: 'Please provide a unique reference.' });
    });
    const { payments } = await build();
    await expect(payments.transfer(payout)).resolves.toMatchObject({ status: 'SUCCEEDED' });
  });

  it('does not read a provider outage as "no such transfer" and send again', async () => {
    const calls = mockProviderApi(() => json(503, { status: false, message: 'Upstream not found' }));
    const { payments } = await build();
    await expect(payments.transfer(payout)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(0);
  });

  it('never reports somebody else\'s transfer as ours', async () => {
    mockProviderApi(() => json(200, {
      status: 'success', data: [{ id: 9, reference: 'another_payout', status: 'SUCCESSFUL', amount: 99, currency: 'NGN' }],
    }));
    const { payments } = await build();
    expect(await payments.getTransfer('payout_1', 'FLUTTERWAVE')).toBeNull();
  });

  it('never reports somebody else\'s payment as ours', async () => {
    mockProviderApi(() => json(200, {
      status: true, data: { id: 9, reference: 'another_order', status: 'success', amount: 99, currency: 'NGN', paid_at: null, channel: null },
    }));
    const { payments } = await build();
    await expect(payments.verifyPayment('order_1', 'PAYSTACK')).rejects.toThrow('different reference');
  });

  it('refuses to reuse a transfer reference for a different amount', async () => {
    const { payments, fakes } = await buildFake();
    await payments.transfer(payout);
    await expect(payments.transfer({ ...payout, amount: 900000 })).rejects.toThrow('already used');
    expect(fakes.paystack.transferCalls).toBe(1);
  });

  it('gives back the reference when a saved card charge times out, so it can be checked and not charged again', async () => {
    const { payments, fakes } = await buildFake();
    fakes.paystack.failNext('chargeAuthorization', 'TIMEOUT', { applied: true });
    const error = await payments.chargeAuthorization({ authorizationCode: 'AUTH_1', email: 'a@example.com', amount: 5000 }).catch((e) => e);
    expect(error.details.reference).toMatch(/^pay_/);
    expect(await payments.verifyPayment(error.details.reference)).toMatchObject({ status: 'SUCCEEDED', amount: 5000 });
  });

  it.each(['', ' ', '.', '..', ['a', 'b'] as unknown as string])('refuses the reference %p before calling out', async (reference) => {
    const calls = mockProviderApi(() => json(200, { status: true, data: [] }));
    const { payments } = await build();
    const attempt = async (run: () => unknown) => run();
    await expect(attempt(() => payments.verifyPayment(reference, 'PAYSTACK'))).rejects.toThrow('Invalid reference');
    await expect(attempt(() => payments.getTransfer(reference, 'PAYSTACK'))).rejects.toThrow('Invalid reference');
    expect(calls).toHaveLength(0);
  });

  it.each(['5,60', '1,00', '5,6', '1,0000', '1 2', ',500', '1e3', '0x10', 'NaN', 'Infinity', ''])('refuses the ambiguous amount %p', (amount) => {
    expect(() => toKobo(amount)).toThrow('Invalid naira amount');
  });

  it('converts 20,000 random amounts both ways without losing a kobo', () => {
    for (let i = 0; i < 20000; i++) {
      const kobo = randomInt(0, 2 ** 47);
      if (toKobo(toNaira(kobo)) !== kobo) throw new Error(`Lost money converting ${kobo}`);
      const naira = randomInt(0, 1_000_000_000);
      if (toKobo(naira / 100) !== naira) throw new Error(`Lost money converting ${naira / 100}`);
    }
  });
});

describe('a genuine payment event is never lost or counted twice', () => {
  const charge = (reference: string) => signWebhook('PAYSTACK', { event: 'charge.success', data: { id: 1, reference } });

  it('asks for a retry when the webhook beats the API, then delivers that same event', async () => {
    const { payments, webhooks, handlers, fakes } = await buildFake();
    const { reference } = await payments.initializePayment({ email: 'a@example.com', amount: 5000 });
    const { rawBody, headers } = charge(reference);
    await expect(webhooks.handle(rawBody, headers)).rejects.toMatchObject({ status: 503 });
    fakes.paystack.completePayment(reference);
    expect(await webhooks.handle(rawBody, headers)).toEqual({ received: true, duplicate: false });
    expect(handlers.events.map((event) => event.type)).toEqual(['charge.succeeded']);
  });

  it('processes an event again after a crash halfway through, instead of calling it a duplicate', async () => {
    const store = new MemoryWebhookStore();
    const crashed = await buildFake({ store, verifyWithApi: false });
    crashed.handlers.before = () => new Promise(() => undefined);
    const { rawBody, headers } = charge('order_1');
    void crashed.webhooks.handle(rawBody, headers);
    await new Promise((resolve) => setTimeout(resolve, 5));

    const restarted = await buildFake({ store, verifyWithApi: false });
    await expect(restarted.webhooks.handle(rawBody, headers)).rejects.toMatchObject({ status: 409 });
    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 10 * 60 * 1000);
    expect(await restarted.webhooks.handle(rawBody, headers)).toEqual({ received: true, duplicate: false });
    expect(restarted.handlers.events).toHaveLength(1);
  });

  it('delivers a Flutterwave event again when the same id changes status', async () => {
    const { webhooks, handlers } = await buildFake({ verifyWithApi: false });
    for (const status of ['pending', 'failed', 'successful', 'successful']) {
      const { rawBody, headers } = signWebhook('FLUTTERWAVE', {
        event: 'charge.completed', data: { id: 7, tx_ref: 'order_1', amount: 50, currency: 'NGN', status },
      });
      await webhooks.handle(rawBody, headers);
    }
    expect(handlers.events.map((event) => event.type)).toEqual(['unhandled', 'charge.failed', 'charge.succeeded']);
  });

  it('runs a handler once when its class is registered under two tokens', async () => {
    const { webhooks, handlers } = await build({ webhooks: { verifyWithApi: false } }, [{ provide: 'ALIAS', useExisting: Handlers }]);
    const { rawBody, headers } = signWebhook('PAYSTACK', { event: 'charge.success', data: { id: 1, reference: 'order_1' } }, paystackKey);
    await webhooks.handle(rawBody, headers);
    expect(handlers.events).toHaveLength(1);
  });
});

describe('forged events and leaks', () => {
  it('checks transfer webhooks with the API, so a leaked secret hash cannot fake a failed payout', async () => {
    const { payments, webhooks, handlers } = await buildFake();
    await payments.transfer({ ...payout, provider: 'FLUTTERWAVE' });
    const { rawBody, headers } = signWebhook('FLUTTERWAVE', {
      event: 'transfer.completed', data: { id: 1, reference: 'payout_1', amount: 1, currency: 'NGN', status: 'FAILED' },
    });
    await webhooks.handle(rawBody, headers);
    expect(handlers.events.map((event) => event.type)).toEqual(['transfer.succeeded']);
    expect(handlers.events[0].amount).toBe(150000);
  });

  it('refuses two merchant accounts with the same Flutterwave secret hash, which would mix up their events', async () => {
    await expect(build({
      accounts: { vendor_1: { flutterwave: { secretKey: flutterwaveKey, secretHash: 'hash' } } },
    })).rejects.toThrow('same Flutterwave secret hash');
  });

  it('rejects 2,000 signatures and bodies that were tampered with', () => {
    const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'order_1', amount: 5000 } }));
    const signature = createHmac('sha512', paystackKey).update(body).digest('hex');
    expect(verifyPaystackSignature(body, signature, paystackKey)).toBe(true);
    for (let i = 0; i < 1000; i++) {
      const tampered = Buffer.from(body);
      tampered[randomInt(tampered.length)] ^= randomInt(1, 256);
      expect(verifyPaystackSignature(tampered, signature, paystackKey)).toBe(false);
      expect(verifyPaystackSignature(body, randomBytes(64).toString('hex'), paystackKey)).toBe(false);
    }
  });

  it('keeps secret keys out of logged services and errors', async () => {
    mockProviderApi(() => json(401, { status: false, message: 'Invalid key' }));
    const { payments, webhooks } = await build({ accounts: { vendor_1: { paystack: { secretKey: 'sk_test_do_not_leak_vendor' } } } });
    const error = await payments.listBanks().catch((e) => e);
    const logged = [
      ...[payments, payments.forAccount('vendor_1'), error].map((value) => inspect(value, { depth: 12 }) + JSON.stringify(value)),
      inspect(webhooks),
    ].join();
    expect(logged).not.toMatch(/do[_-]not[_-]leak/);
  });
});

describe('random failures', () => {
  const chance = (percent: number) => randomInt(100) < percent;

  it('pays each reference at most once, and a rejected payout never went out, over 2,000 random outages', async () => {
    const sent = new Map<string, Transfer>();
    let paid = 0;
    let rejections = true;
    const flaky = {
      name: 'PAYSTACK',
      async findTransfer(reference: string) {
        await Promise.resolve();
        if (chance(25)) throw new PaymentsError('PROVIDER_UNAVAILABLE', 'PAYSTACK', 'outage');
        return sent.get(reference) ?? null;
      },
      async transfer(input: TransferInput & { currency: string }) {
        await Promise.resolve();
        if (sent.has(input.reference)) throw new PaymentsError('REQUEST_REJECTED', 'PAYSTACK', 'Please provide a unique reference');
        if (rejections && chance(15)) throw new PaymentsError('REQUEST_REJECTED', 'PAYSTACK', 'Your balance is not enough');
        if (chance(15)) throw new PaymentsError('TIMEOUT', 'PAYSTACK', 'lost on the way there');
        paid++;
        sent.set(input.reference, {
          provider: 'PAYSTACK', reference: input.reference, providerReference: '1', status: 'SUCCEEDED',
          amount: input.amount, currency: input.currency, raw: null,
        });
        if (chance(20)) throw new PaymentsError('TIMEOUT', 'PAYSTACK', 'lost on the way back');
        if (chance(10)) throw new TypeError('unexpected reply');
        return sent.get(input.reference)!;
      },
    } as unknown as PaymentProvider;
    const { payments } = await build({ providers: [flaky], transferPollMs: 0 });

    const run = async (i: number) => {
      const input = { ...payout, reference: `random_${i}` };
      const workers = i % 2 ? 3 : 1;
      rejections = workers === 1;
      for (let round = 0; round < 2; round++) {
        const results = await Promise.allSettled(Array.from({ length: workers }, () => payments.transfer(input)));
        for (const result of results) {
          const claimsNotSent = result.status === 'rejected' && result.reason.code === 'REQUEST_REJECTED';
          if (claimsNotSent && sent.has(input.reference)) throw new Error(`${input.reference} was paid but reported as rejected`);
          if (result.status === 'fulfilled' && !sent.has(input.reference)) throw new Error(`${input.reference} was reported paid but was not`);
        }
      }
    };
    for (let i = 0; i < 2000; i++) await run(i);
    expect(paid).toBe(sent.size);
    expect(paid).toBeGreaterThan(1000);
  }, 60000);

  it('credits every payment exactly once over 1,000 deliveries with late APIs, failing handlers and resends', async () => {
    const { payments, webhooks, handlers, fakes } = await buildFake();
    handlers.before = () => {
      if (chance(30)) throw new Error('database down');
    };
    for (let i = 0; i < 1000; i++) {
      const { reference } = await payments.initializePayment({ email: 'a@example.com', amount: 5000 + i });
      const { rawBody, headers } = signWebhook('PAYSTACK', { event: 'charge.success', data: { id: i, reference } });
      const lag = randomInt(4);
      let accepted = false;
      for (let attempt = 0; !accepted; attempt++) {
        if (attempt === lag) fakes.paystack.completePayment(reference);
        const results = await Promise.allSettled([1, 2].map(() => webhooks.handle(rawBody, headers)));
        accepted = results.every((result) => result.status === 'fulfilled');
      }
      const credited = handlers.events.filter((event) => event.reference === reference);
      if (credited.length !== 1 || credited[0].amount !== 5000 + i) throw new Error(`Payment ${i} was credited ${credited.length} times`);
    }
  }, 60000);

  it('never credits anything from 2,000 malformed but signed bodies', async () => {
    const { webhooks, handlers } = await buildFake();
    const values = [null, undefined, '', 0, -1, 1e21, 0.001, 'NaN', [], {}, true, '__proto__', '../x', 'order_1'];
    const any = () => values[randomInt(values.length)];
    for (let i = 0; i < 2000; i++) {
      const data = { id: any(), reference: any(), tx_ref: any(), txRef: any(), amount: any(), status: chance(50) ? 'successful' : any(), currency: any() };
      const provider = chance(50) ? 'PAYSTACK' : 'FLUTTERWAVE';
      const event = provider === 'PAYSTACK' ? 'charge.success' : 'charge.completed';
      const { rawBody, headers } = signWebhook(provider, chance(10) ? any() ?? null : { event: chance(80) ? event : any(), data: chance(90) ? data : any() });
      await webhooks.handle(rawBody, headers).catch(() => undefined);
    }
    expect(handlers.events.filter((event) => event.type === 'charge.succeeded')).toEqual([]);
  }, 60000);
});
