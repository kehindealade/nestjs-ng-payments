import { DynamicModule, Injectable, Module } from '@nestjs/common';
import { createHmac } from 'crypto';
import { FakePaymentProvider } from './fake-payment.provider';
import { PaymentsModule } from '../payments.module';
import { PaymentsModuleOptions } from '../payments.options';
import { ProviderName } from '../payments.types';

export const FAKE_PAYSTACK_SECRET_KEY = 'sk_test_fake_payments';
export const FAKE_FLUTTERWAVE_SECRET_HASH = 'fake-flutterwave-secret-hash';

/** The fake providers behind PaymentsTestingModule. Get it with `moduleRef.get(FakePayments)`. */
@Injectable()
export class FakePayments {
  readonly paystack = new FakePaymentProvider('PAYSTACK');
  readonly flutterwave = new FakePaymentProvider('FLUTTERWAVE');
}

/** PaymentsModule wired to in-memory fake providers: no network, no keys. Webhooks are checked against fake secrets. */
@Module({})
export class PaymentsTestingModule {
  static forRoot(options: Pick<PaymentsModuleOptions, 'defaultProvider' | 'webhooks'> = {}): DynamicModule {
    const fakes = new FakePayments();
    return {
      module: PaymentsTestingModule,
      global: true,
      imports: [
        PaymentsModule.forRoot({
          ...options,
          paystack: { secretKey: FAKE_PAYSTACK_SECRET_KEY },
          flutterwave: { secretKey: 'FLWSECK_TEST-fake-X', secretHash: FAKE_FLUTTERWAVE_SECRET_HASH },
          providers: [fakes.paystack, fakes.flutterwave],
          transferPollMs: 1,
        }),
      ],
      providers: [{ provide: FakePayments, useValue: fakes }],
      exports: [FakePayments],
    };
  }
}

/** Builds a correctly signed webhook for `PaymentWebhooksService.handle`. Defaults to the testing module's secrets. */
export function signWebhook(provider: ProviderName, body: unknown, secret?: string) {
  const rawBody = Buffer.from(JSON.stringify(body));
  if (provider === 'PAYSTACK') {
    const signature = createHmac('sha512', secret ?? FAKE_PAYSTACK_SECRET_KEY).update(rawBody).digest('hex');
    return { rawBody, headers: { 'x-paystack-signature': signature } };
  }
  return { rawBody, headers: { 'verif-hash': secret ?? FAKE_FLUTTERWAVE_SECRET_HASH } };
}
