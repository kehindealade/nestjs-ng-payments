import { createClient } from 'redis';
import { randomUUID } from 'crypto';
import { MemoryWebhookStore, RedisWebhookStore, WebhookStore } from './webhook-store';

async function claimsOnce(store: WebhookStore) {
  const key = `event_${randomUUID()}`;
  expect(await store.claim(key, 60)).toBe(true);
  expect(await store.claim(key, 60)).toBe(false);
  await store.release(key);
  expect(await store.claim(key, 60)).toBe(true);
}

describe('webhook stores', () => {
  it('memory store claims a key once until released', async () => {
    await claimsOnce(new MemoryWebhookStore());
  });

  (process.env.REDIS_URL ? describe : describe.skip)('redis store against a real Redis', () => {
    const client = createClient({ url: process.env.REDIS_URL });

    beforeAll(async () => {
      await client.connect();
    });

    afterAll(async () => {
      await client.quit();
    });

    it('claims a key once until released', async () => {
      await claimsOnce(new RedisWebhookStore(client));
    });

    it('lets only one of many concurrent claims win', async () => {
      const store = new RedisWebhookStore(client);
      const key = `event_${randomUUID()}`;
      const results = await Promise.all(Array.from({ length: 20 }, () => store.claim(key, 60)));
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    it('expires claims after their ttl', async () => {
      const store = new RedisWebhookStore(client, 'test:');
      const key = `event_${randomUUID()}`;
      await store.claim(key, 1);
      expect(await client.ttl(`test:${key}`)).toBeGreaterThan(0);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(await store.claim(key, 60)).toBe(true);
    });
  });
});
