/** `claimed`: this call may process the event. `in_progress`: another call is on it. `done`: already handled. */
export type WebhookClaim = 'claimed' | 'in_progress' | 'done';

/** Remembers which webhook events were handled, so a resent event isn't processed twice. */
export interface WebhookStore {
  /** Atomically claims the key for `leaseSeconds`. If the process dies, the lease ends and a retry can claim it again. */
  claim(key: string, leaseSeconds: number): Promise<WebhookClaim>;
  /** Marks the event as handled, once every handler has finished. */
  complete(key: string, ttlSeconds: number): Promise<void>;
  /** Frees a key so the provider's next retry is processed, used when a handler fails. */
  release(key: string): Promise<void>;
}

/** In-process store for development and single-instance apps. Use RedisWebhookStore when you run more than one instance. */
export class MemoryWebhookStore implements WebhookStore {
  private readonly keys = new Map<string, { state: 'in_progress' | 'done'; expiresAt: number }>();

  async claim(key: string, leaseSeconds: number): Promise<WebhookClaim> {
    const existing = this.keys.get(key);
    if (existing && existing.expiresAt > Date.now()) return existing.state;
    this.keys.set(key, { state: 'in_progress', expiresAt: Date.now() + leaseSeconds * 1000 });
    return 'claimed';
  }

  async complete(key: string, ttlSeconds: number) {
    this.keys.set(key, { state: 'done', expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async release(key: string) {
    this.keys.delete(key);
  }
}

/** Shared store on Redis, for apps with several instances. Takes a connected node-redis (v4+) client. */
export class RedisWebhookStore implements WebhookStore {
  constructor(
    private readonly client: {
      set(key: string, value: string, options: { NX?: true; EX: number }): Promise<string | null>;
      get(key: string): Promise<string | null>;
      del(key: string): Promise<number>;
    },
    private readonly prefix = 'payments:webhook:',
  ) {}

  async claim(key: string, leaseSeconds: number): Promise<WebhookClaim> {
    if ((await this.client.set(this.prefix + key, 'in_progress', { NX: true, EX: leaseSeconds })) === 'OK') return 'claimed';
    return (await this.client.get(this.prefix + key)) === 'done' ? 'done' : 'in_progress';
  }

  async complete(key: string, ttlSeconds: number) {
    await this.client.set(this.prefix + key, 'done', { EX: ttlSeconds });
  }

  async release(key: string) {
    await this.client.del(this.prefix + key);
  }
}
