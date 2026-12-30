import {
  BadRequestException, ConflictException, Inject, Injectable, OnModuleInit, ServiceUnavailableException, UnauthorizedException,
} from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { PAYMENT_EVENT_HANDLER } from './on-payment-event.decorator';
import { verifyFlutterwaveSignature, verifyPaystackSignature } from './signatures';
import { MemoryWebhookStore, WebhookStore } from './webhook-store';
import { toPaymentEvent } from './events';
import { PaymentEvent, PaymentEventType } from './payment-event';
import { PAYMENTS_OPTIONS, PaymentsModuleOptions } from '../payments.options';
import { PaymentsService } from '../payments.service';
import { ProviderName } from '../payments.types';

/** Verifies, deduplicates and dispatches provider webhooks to `@OnPaymentEvent` handlers. */
@Injectable()
export class PaymentWebhooksService implements OnModuleInit {
  private readonly handlers: Array<{ types: Array<PaymentEventType | '*'>; run: (event: PaymentEvent) => unknown }> = [];
  private readonly store: WebhookStore;
  readonly #options: PaymentsModuleOptions;

  constructor(
    @Inject(PAYMENTS_OPTIONS) options: PaymentsModuleOptions,
    private readonly payments: PaymentsService,
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {
    this.#options = options;
    const hashes = [options, ...Object.values(options.accounts ?? {})].map((keys) => keys.flutterwave?.secretHash).filter(Boolean);
    if (new Set(hashes).size !== hashes.length) {
      throw new Error('Two accounts have the same Flutterwave secret hash, so their webhooks cannot be told apart');
    }
    this.store = options.webhooks?.store ?? new MemoryWebhookStore();
  }

  onModuleInit(): void {
    const instances = new Set(this.discovery.getProviders().map((wrapper) => wrapper.instance));
    for (const instance of instances) {
      if (!instance || typeof instance !== 'object') continue;
      for (const method of this.scanner.getAllMethodNames(Object.getPrototypeOf(instance))) {
        const types = this.reflector.get<Array<PaymentEventType | '*'>>(PAYMENT_EVENT_HANDLER, instance[method]);
        if (types) this.handlers.push({ types, run: (event) => instance[method](event) });
      }
    }
  }

  /**
   * Handles one webhook request. Pass the raw body (create the app with `{ rawBody: true }`), the headers
   * and the client IP. Throws 401 for a bad signature, 503 when the provider's API doesn't confirm the event yet and
   * 409 while another call is handling it; rethrows handler errors. The provider retries all of these.
   */
  async handle(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, ip?: string) {
    if (!rawBody) throw new Error('Raw body is missing: create the Nest app with { rawBody: true }');
    const allowedIps = this.#options.webhooks?.allowedIps;
    if (allowedIps?.length && (!ip || !allowedIps.includes(ip))) throw new UnauthorizedException('Webhook rejected');

    const header = (name: string) => [headers[name]].flat()[0];
    const accounts = [
      { id: null, keys: this.#options },
      ...Object.entries(this.#options.accounts ?? {}).map(([id, keys]) => ({ id, keys })),
    ];
    let provider: ProviderName;
    let account: (typeof accounts)[number] | undefined;
    if (header('x-paystack-signature') !== undefined) {
      provider = 'PAYSTACK';
      account = accounts.find(({ keys }) =>
        keys.paystack && verifyPaystackSignature(rawBody, header('x-paystack-signature'), keys.paystack.secretKey));
    } else if (header('verif-hash') !== undefined) {
      provider = 'FLUTTERWAVE';
      account = accounts.find(({ keys }) => verifyFlutterwaveSignature(header('verif-hash'), keys.flutterwave?.secretHash ?? ''));
    } else {
      throw new UnauthorizedException('Webhook has no provider signature');
    }
    if (!account) throw new UnauthorizedException('Invalid webhook signature');

    let body: unknown;
    try {
      body = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Webhook body is not valid JSON');
    }
    const event = toPaymentEvent(provider, body as Record<string, unknown>);
    if (account.id) {
      event.account = account.id;
      event.key = `${account.id}:${event.key}`;
    }

    const kind = event.type.split('.')[0];
    const verify = this.#options.webhooks?.verifyWithApi !== false && (kind === 'charge' || kind === 'transfer');
    if (verify && (typeof event.reference !== 'string' || !event.reference)) {
      event.type = 'unhandled';
    } else if (verify && event.reference) {
      const payments = account.id ? this.payments.forAccount(account.id) : this.payments;
      if (kind === 'charge') event.payment = await payments.verifyPayment(event.reference, provider);
      else event.transfer = await payments.getTransfer(event.reference, provider);

      const record = event.payment ?? event.transfer;
      const settled = record && ['SUCCEEDED', 'FAILED', 'REVERSED'].includes(record.status);
      if (!record || (!settled && event.type !== 'charge.failed')) {
        throw new ServiceUnavailableException(`${provider} has not confirmed this event yet`);
      }
      event.amount = record.amount;
      event.currency = record.currency;
      event.type = !settled || (kind === 'charge' && record.status === 'REVERSED')
        ? 'unhandled'
        : `${kind}.${record.status.toLowerCase()}` as PaymentEventType;
    }
    // flutterwave reuses one id while a payment moves from pending to failed or successful
    if (provider === 'FLUTTERWAVE') event.key = `${event.key}:${event.type}`;

    const claim = await this.store.claim(event.key, 300);
    if (claim === 'done') return { received: true, duplicate: true };
    if (claim === 'in_progress') throw new ConflictException('This event is already being handled');
    try {
      for (const handler of this.handlers) {
        if (handler.types.includes('*') || handler.types.includes(event.type)) await handler.run(event);
      }
    } catch (error) {
      await this.store.release(event.key).catch(() => undefined);
      throw error;
    }
    await this.store.complete(event.key, 7 * 24 * 3600);
    return { received: true, duplicate: false };
  }
}
