import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  controllers: [OrdersController, WebhooksController],
  providers: [OrdersService],
})
export class OrdersModule {}
