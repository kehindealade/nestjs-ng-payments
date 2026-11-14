import {
  BadRequestException, Inject, Injectable, OnModuleInit, UnauthorizedException,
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

  constructor(
    @Inject(PAYMENTS_OPTIONS) private readonly options: PaymentsModuleOptions,
    private readonly payments: PaymentsService,
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {
    this.store = options.webhooks?.store ?? new MemoryWebhookStore();
  }

  onModuleInit(): void {
    for (const wrapper of this.discovery.getProviders()) {
      const instance = wrapper.instance;
      if (!instance || typeof instance !== 'object') continue;
      for (const method of this.scanner.getAllMethodNames(Object.getPrototypeOf(instance))) {
        const types = this.reflector.get<Array<PaymentEventType | '*'>>(PAYMENT_EVENT_HANDLER, instance[method]);
        if (types) this.handlers.push({ types, run: (event) => instance[method](event) });
      }
    }
  }

  /**
   * Handles one webhook request. Pass the raw body (create the app with `{ rawBody: true }`), the headers
   * and the client IP. Throws 401 for a bad signature; rethrows handler errors so the provider retries.
   */
  async handle(rawBody: Buffer | undefined, headers: Record<string, string | string[] | undefined>, ip?: string) {
    if (!rawBody) throw new Error('Raw body is missing: create the Nest app with { rawBody: true }');
    const allowedIps = this.options.webhooks?.allowedIps;
    if (allowedIps?.length && (!ip || !allowedIps.includes(ip))) throw new UnauthorizedException('Webhook rejected');

    const header = (name: string) => [headers[name]].flat()[0];
    const accounts = [
      { id: null, keys: this.options },
      ...Object.entries(this.options.accounts ?? {}).map(([id, keys]) => ({ id, keys })),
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

    if (this.options.webhooks?.verifyWithApi !== false && event.type.startsWith('charge.') && event.reference) {
      const payments = account.id ? this.payments.forAccount(account.id) : this.payments;
      const payment = await payments.verifyPayment(event.reference, provider);
      event.payment = payment;
      event.amount = payment.amount;
      event.currency = payment.currency;
      event.type = payment.status === 'SUCCEEDED' ? 'charge.succeeded' : payment.status === 'FAILED' ? 'charge.failed' : 'unhandled';
    }

    if (!(await this.store.claim(event.key, 7 * 24 * 3600))) return { received: true, duplicate: true };
    try {
      for (const handler of this.handlers) {
        if (handler.types.includes('*') || handler.types.includes(event.type)) await handler.run(event);
      }
    } catch (error) {
      await this.store.release(event.key);
      throw error;
    }
    return { received: true, duplicate: false };
  }
}
