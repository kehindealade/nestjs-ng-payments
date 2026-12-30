# @kehindealade/nestjs-ng-payments

Paystack and Flutterwave for NestJS behind one API: payments, saved cards, refunds, transfers that never pay twice, verified webhooks, a bank table that works across both providers, and NUBAN validation.

## Features

* **One API, two providers:** start and verify payments, charge saved cards, refund, page through history, list banks and look up account names on Paystack or Flutterwave with the same calls.
* **Kobo everywhere:** every amount in and out is integer kobo. Flutterwave's naira is converted at the boundary, never with floating point maths.
* **Transfers that never pay twice:** a reference is required, an existing transfer is returned instead of resending, and a timed out send is looked up by reference before anything else happens.
* **Verified webhooks:** signature checks on the raw body, re-checking charges and transfers with the provider's API, once-only handling (in memory or Redis), and `@OnPaymentEvent` handlers. Understands both Flutterwave webhook formats: `{ event, data }` and the older flat one many v3 accounts still receive.
* **Bank table across providers:** the same bank has different codes on each provider, and the same code can mean different banks (Paystack 303 is Lotus Bank, Flutterwave 303 is ChamsMobile). `bankCodeFor` gives the right one.
* **NUBAN:** CBN check digit validation and bank guessing before any API call.
* **Merchant accounts:** keep one set of keys per vendor or business with `accounts`, call `payments.forAccount(id)`, and webhooks tell you which account signed them.
* **Testing module:** fake providers and a webhook signer, so your app's tests need no network or keys.
* **Safe defaults:** live keys are refused outside production, test and live keys can't be mixed, writes are never retried, every call has a timeout, errors are typed.

Starting a new app? Clone the [payments starter](https://github.com/kehindealade/nestjs-ng-payments-starter): orders, refunds and payouts on Postgres with this package already wired in and tested.

## Status

**Done**

| Feature | Paystack | Flutterwave |
| --- | --- | --- |
| Start and verify payments | ✅ | ✅ |
| Charge saved cards | ✅ | ✅ |
| Refunds, full and partial | ✅ | 🧪 |
| Transaction history | ✅ | 🧪 |
| Send transfers | 🧪 | 🧪 |
| Look up transfers by reference | 🧪 | 🧪 |
| List banks | ✅ | ✅ |
| Look up account names | 🧪 | ✅ |
| Charge webhooks | ✅ | ✅ |
| Transfer webhooks | 🧪 | 🧪 |
| Refund webhooks | 🧪 | ❌ |
| Several merchant accounts | 🧪 | 🧪 |

✅ tested against the provider's real test mode. 🧪 built, but the success case is not proven there yet; [why](#tested-against-the-real-sandboxes). ❌ not supported, arrives as `unhandled`.

Also done: once-only webhook handling in memory or Redis, the cross-provider bank table, NUBAN validation, kobo helpers, and the testing module.

**In progress**

* [ ] Prove a real payout from start to finish on both providers (needs a verified business account)
* [ ] Prove Flutterwave refunds and history once its sandbox supports them
* [ ] See `refund.processed` and `refund.failed` webhooks arrive for real

**To do**

* [ ] Flutterwave refund webhooks
* [ ] Monnify
* [ ] Virtual accounts
* [ ] Subscriptions
* [ ] Split payments
* [ ] Bulk transfers
* [ ] Checker for payments and payouts stuck on pending
* [ ] Reconciliation helper
* [ ] Provider health checks and failover

Need one of these, or something else? [Open an issue](https://github.com/kehindealade/nestjs-ng-payments/issues).

## Install

```bash
npm install @kehindealade/nestjs-ng-payments
```

Requires Node.js 20+ and NestJS 11.

## Setup

1. Register the module with your keys.

```ts
PaymentsModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService) => ({
    paystack: { secretKey: config.getOrThrow('PAYSTACK_SECRET_KEY') },
    flutterwave: {
      secretKey: config.getOrThrow('FLUTTERWAVE_SECRET_KEY'),
      secretHash: config.getOrThrow('FLUTTERWAVE_SECRET_HASH'),
    },
  }),
}),
```

2. Create the app with the raw body kept, so webhook signatures can be checked.

```ts
const app = await NestFactory.create(AppModule, { rawBody: true });
```

3. Add one webhook endpoint for both providers and point both dashboards at it.

```ts
@Post('webhooks/payments')
@HttpCode(200)
receive(@Req() req: RawBodyRequest<Request>) {
  return this.webhooks.handle(req.rawBody, req.headers, req.ip);
}
```

## Usage

```ts
const { checkoutUrl, reference } = await payments.initializePayment({
  email: 'buyer@example.com',
  amount: 560050,
  callbackUrl: 'https://shop.example.com/orders/callback',
});

const payment = await payments.verifyPayment(reference);
if (payment.status === 'SUCCEEDED' && payment.amount === order.amount && payment.currency === 'NGN') markPaid(order);
```

```ts
@OnPaymentEvent('charge.succeeded')
async paid(event: PaymentEvent) {
  // event.payment is the provider's own record, fetched after the webhook arrived. for transfer events it is event.transfer
}
```

```ts
await payments.chargeAuthorization({ authorizationCode, email, amount: 120000 });
await payments.refund({ reference, amount: 100000 });

for await (const payment of payments.transactions({ from: new Date('2026-11-01') })) {
  // every page, fetched as you go
}
```

```ts
await payments.transfer({
  provider: 'FLUTTERWAVE',
  reference: payout.id,
  amount: 150000,
  accountNumber: '0690000032',
  bankCode: bankCodeFor('FLUTTERWAVE', 'kuda'),
});
```

Several merchant accounts, e.g. one per vendor:

```ts
PaymentsModule.forRoot({
  accounts: {
    vendor_1: { paystack: { secretKey: process.env.VENDOR_1_PAYSTACK_KEY! } },
    vendor_2: { flutterwave: { secretKey: process.env.VENDOR_2_FLW_KEY!, secretHash: process.env.VENDOR_2_FLW_HASH! } },
  },
});

await payments.forAccount('vendor_1').initializePayment({ email, amount: 560050 });

@OnPaymentEvent('charge.succeeded')
paid(event: PaymentEvent) {
  // event.account is 'vendor_1', or null for the default keys
}
```

Webhook events: `charge.succeeded`, `charge.failed`, `transfer.succeeded`, `transfer.failed`, `transfer.reversed`, `refund.pending`, `refund.processed`, `refund.failed`, and `unhandled` (with the original payload) for anything else. For refund events, `reference` is the payment that was refunded.

Errors are `PaymentsError` with a `code`: `INVALID_CREDENTIALS`, `NOT_FOUND`, `REQUEST_REJECTED`, `RATE_LIMITED`, `PROVIDER_UNAVAILABLE` or `TIMEOUT`. Only `REQUEST_REJECTED` means a transfer was not sent. After `TIMEOUT` or `PROVIDER_UNAVAILABLE` the outcome is unknown: keep the payout pending and check it with `getTransfer`, never resend under a new reference. The same goes for refunds and saved card charges; a failed charge has its reference in `error.details.reference`.

## Testing your app

```ts
import { FakePayments, PaymentsTestingModule, signWebhook } from '@kehindealade/nestjs-ng-payments/testing';

const moduleRef = await Test.createTestingModule({
  imports: [PaymentsTestingModule.forRoot(), OrdersModule],
}).compile();

const fakes = moduleRef.get(FakePayments);
fakes.paystack.completePayment(reference);
fakes.paystack.failNext('transfer', 'TIMEOUT', { applied: true });
const { rawBody, headers } = signWebhook('PAYSTACK', { event: 'charge.success', data: { id: 1, reference } });
```

## Design decisions

* **Writes are never retried.** Neither provider deduplicates refunds, and a blind transfer retry is how double payouts happen. Reads retry on network errors, 429 and 5xx.
* **The API is trusted over the webhook.** A charge webhook is re-checked with the provider before your handler runs, as Flutterwave's own docs advise, so a replayed or mistaken success never marks an order paid.
* **Transfers are re-checked too.** Flutterwave's `verif-hash` is a fixed secret, not a signature of the body, so anyone who gets hold of it could announce a failed payout and trick your app into paying again.
* **Unconfirmed events are sent back.** If the API doesn't confirm a success yet, the webhook answers 503 so the provider retries, instead of acknowledging an event nobody handled. Turn on webhook retries in the Flutterwave dashboard.
* **Handled means finished.** An event is claimed for 5 minutes and marked done only after every handler succeeds, so a crash halfway doesn't lose it. Handlers can therefore run again after a failure: lock the row and check its status, as the example does.
* **No replay time window.** Neither provider signs a timestamp into its webhooks, so an age check would be meaningless. The once-only store and the API re-check do that job.
* **The bank table is matched by hand.** Codes alone are not safe to match on, and a sandbox test checks every entry against both providers' live lists.

## Tested against the real sandboxes

`npm run test:sandbox` runs against Paystack and Flutterwave test mode with your keys.

Genuine webhooks from both providers were also received by the example app through a tunnel and verified end to end. That run found two things a mocked test would not have: Flutterwave sent its older flat webhook format, not the one in its current docs, and that format has no event id, which made every such webhook share one once-only key. Both are fixed and covered by regression tests.

What the sandboxes could not prove, and how it is covered instead:

* **Payouts:** Paystack needs a Registered Business and Flutterwave needs transfers enabled, so neither sandbox makes a real transfer on an unverified account. Lookups by reference and the rejections are tested for real, and the never-pay-twice logic is tested with the fake provider.
* **Flutterwave refunds:** the sandbox's refund endpoint fails on Flutterwave's side for valid refunds. The over-refund rejection is tested; the success response mapping follows Flutterwave's docs.
* **Flutterwave history:** the sandbox returns no transactions, so `transactions()` is proven on Paystack.
* **Refund webhooks:** a real Paystack `refund.pending` webhook was captured and mapped. `refund.processed` and `refund.failed` follow the same payload and Paystack's event names; test refunds don't settle quickly enough to observe them.
* **Redis store:** tested against a real Redis in CI (`REDIS_URL`), including twenty concurrent claims where exactly one wins.

## License

MIT
