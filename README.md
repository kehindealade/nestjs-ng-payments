# nestjs-ng-payments

Paystack and Flutterwave for NestJS behind one API. The package lives in `packages/nestjs-ng-payments` (see its [README](packages/nestjs-ng-payments/README.md)); `examples/shop-api` is a small shop that uses it, and [nestjs-ng-payments-starter](https://github.com/kehindealade/nestjs-ng-payments-starter) is a full starter app to build on.

## Requirements & Setup

* Node.js (20+)
* Paystack and Flutterwave test keys (free, no documents needed for test mode)

```bash
# 1. Install dependencies
npm install

# 2. Add your test keys
cat > .env <<'KEYS'
PAYSTACK_SECRET_KEY=sk_test_...
FLUTTERWAVE_SECRET_KEY=FLWSECK_TEST-...
FLUTTERWAVE_SECRET_HASH=any-long-random-string
FLUTTERWAVE_ENCRYPTION_KEY=FLWSECK_TEST...
KEYS

# 3. Build the package
npm run build

# 4. Run the example shop on http://localhost:3400
npm run build -w examples/shop-api && npm start -w examples/shop-api
```

## Tests

```bash
npm test                                            # unit tests, no network
npm test -w examples/shop-api                       # example shop against the fake providers
npm run test:sandbox -w packages/nestjs-ng-payments # against the real Paystack and Flutterwave sandboxes
```
