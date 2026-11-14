import { DynamicModule, Module } from '@nestjs/common';
import { PAYMENTS_OPTIONS, PaymentsModuleAsyncOptions, PaymentsModuleOptions } from './payments.options';
import { PaymentsService } from './payments.service';

/** Registers PaymentsService globally. */
@Module({})
export class PaymentsModule {
  /** Configure with static options. */
  static forRoot(options: PaymentsModuleOptions): DynamicModule {
    return {
      module: PaymentsModule,
      global: true,
      providers: [{ provide: PAYMENTS_OPTIONS, useValue: options }, PaymentsService],
      exports: [PaymentsService, PAYMENTS_OPTIONS],
    };
  }

  /** Configure from a factory, e.g. with keys from ConfigService. */
  static forRootAsync(options: PaymentsModuleAsyncOptions): DynamicModule {
    return {
      module: PaymentsModule,
      global: true,
      imports: options.imports ?? [],
      providers: [
        { provide: PAYMENTS_OPTIONS, useFactory: options.useFactory, inject: options.inject ?? [] },
        PaymentsService,
      ],
      exports: [PaymentsService, PAYMENTS_OPTIONS],
    };
  }
}
