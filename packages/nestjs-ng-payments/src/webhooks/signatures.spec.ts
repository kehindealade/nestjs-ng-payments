import { createHmac } from 'crypto';
import { verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';

describe('webhook signatures', () => {
  const secretKey = 'sk_test_abc123';
  const body = JSON.stringify({ event: 'charge.success', data: { reference: 'ref_1', amount: 560050 } });
  const signature = createHmac('sha512', secretKey).update(body).digest('hex');

  it('accepts a genuine Paystack signature over the raw body', () => {
    expect(verifyPaystackSignature(body, signature, secretKey)).toBe(true);
    expect(verifyPaystackSignature(Buffer.from(body), signature, secretKey)).toBe(true);
  });

  it('rejects a tampered body, a wrong key or a missing header', () => {
    expect(verifyPaystackSignature(body.replace('560050', '999999'), signature, secretKey)).toBe(false);
    expect(verifyPaystackSignature(body, signature, 'sk_test_other')).toBe(false);
    expect(verifyPaystackSignature(body, undefined, secretKey)).toBe(false);
    expect(verifyPaystackSignature(body, 'short', secretKey)).toBe(false);
  });

  it('accepts only the exact Flutterwave secret hash', () => {
    expect(verifyFlutterwaveSignature('my-secret-hash', 'my-secret-hash')).toBe(true);
    expect(verifyFlutterwaveSignature('my-secret-hasH', 'my-secret-hash')).toBe(false);
    expect(verifyFlutterwaveSignature(undefined, 'my-secret-hash')).toBe(false);
    expect(verifyFlutterwaveSignature('anything', '')).toBe(false);
  });
});
