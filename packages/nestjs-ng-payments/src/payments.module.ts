import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { PAYMENTS_OPTIONS, PaymentsModuleAsyncOptions, PaymentsModuleOptions } from './payments.options';
import { PaymentsService } from './payments.service';
import { PaymentWebhooksService } from './webhooks/payment-webhooks.service';

/** Registers PaymentsService and PaymentWebhooksService globally. */
@Module({})
export class PaymentsModule {
  /** Configure with static options. */
  static forRoot(options: PaymentsModuleOptions): DynamicModule {
    return {
      module: PaymentsModule,
      global: true,
      imports: [DiscoveryModule],
      providers: [{ provide: PAYMENTS_OPTIONS, useValue: options }, PaymentsService, PaymentWebhooksService],
      exports: [PaymentsService, PaymentWebhooksService, PAYMENTS_OPTIONS],
    };
  }

  /** Configure from a factory, e.g. with keys from ConfigService. */
  static forRootAsync(options: PaymentsModuleAsyncOptions): DynamicModule {
    return {
      module: PaymentsModule,
      global: true,
      imports: [DiscoveryModule, ...(options.imports ?? [])],
      providers: [
        { provide: PAYMENTS_OPTIONS, useFactory: options.useFactory, inject: options.inject ?? [] },
        PaymentsService,
        PaymentWebhooksService,
      ],
      exports: [PaymentsService, PaymentWebhooksService, PAYMENTS_OPTIONS],
    };
  }
}
