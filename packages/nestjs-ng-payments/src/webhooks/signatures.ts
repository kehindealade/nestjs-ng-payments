import { createHmac, timingSafeEqual } from 'crypto';

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Verifies Paystack's `x-paystack-signature`: a hex HMAC-SHA512 of the raw request body, keyed with your secret key. */
export function verifyPaystackSignature(rawBody: Buffer | string, signature: string | undefined, secretKey: string) {
  if (!signature) return false;
  const expected = createHmac('sha512', secretKey).update(rawBody).digest('hex');
  return safeEqual(expected, signature);
}

/** Verifies Flutterwave's `verif-hash` header, which must equal the secret hash set in your dashboard. */
export function verifyFlutterwaveSignature(verifHash: string | undefined, secretHash: string) {
  if (!verifHash || !secretHash) return false;
  return safeEqual(verifHash, secretHash);
}
