import { Controller, HttpCode, Post, RawBodyRequest, Req } from '@nestjs/common';
import { Request } from 'express';
import { PaymentWebhooksService } from '@kehindealade/nestjs-ng-payments';

@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: PaymentWebhooksService) {}

  @Post('payments')
  @HttpCode(200)
  receive(@Req() req: RawBodyRequest<Request>) {
    return this.webhooks.handle(req.rawBody, req.headers, req.ip);
  }
}
