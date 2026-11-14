/** Remembers which webhook events were handled, so a resent event isn't processed twice. */
export interface WebhookStore {
  /** Returns true if this call claimed the key, false if it was already claimed. */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
  /** Frees a key so the provider's next retry is processed, used when a handler fails. */
  release(key: string): Promise<void>;
}

/** In-process store for development and single-instance apps. Use RedisWebhookStore when you run more than one instance. */
export class MemoryWebhookStore implements WebhookStore {
  private readonly keys = new Map<string, number>();

  async claim(key: string, ttlSeconds: number) {
    const now = Date.now();
    const expiresAt = this.keys.get(key);
    if (expiresAt && expiresAt > now) return false;
    this.keys.set(key, now + ttlSeconds * 1000);
    return true;
  }

  async release(key: string) {
    this.keys.delete(key);
  }
}

/** Shared store on Redis, for apps with several instances. Takes a connected node-redis (v4+) client. */
export class RedisWebhookStore implements WebhookStore {
  constructor(
    private readonly client: {
      set(key: string, value: string, options: { NX: true; EX: number }): Promise<string | null>;
      del(key: string): Promise<number>;
    },
    private readonly prefix = 'payments:webhook:',
  ) {}

  async claim(key: string, ttlSeconds: number) {
    return (await this.client.set(this.prefix + key, '1', { NX: true, EX: ttlSeconds })) === 'OK';
  }

  async release(key: string) {
    await this.client.del(this.prefix + key);
  }
}
