import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PaymentsModule } from '@kehindealade/nestjs-ng-payments';
import { OrdersModule } from './orders/orders.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    PaymentsModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        paystack: { secretKey: config.getOrThrow<string>('PAYSTACK_SECRET_KEY') },
        flutterwave: {
          secretKey: config.getOrThrow<string>('FLUTTERWAVE_SECRET_KEY'),
          secretHash: config.getOrThrow<string>('FLUTTERWAVE_SECRET_HASH'),
        },
      }),
    }),
    OrdersModule,
  ],
})
export class AppModule {}
