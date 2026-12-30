import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { OnPaymentEvent, Payment, PaymentEvent, PaymentsError, PaymentsService } from '@kehindealade/nestjs-ng-payments';
import { Order } from './order';
import { CreateOrderDto } from './dto/create-order.dto';

@Injectable()
export class OrdersService {
  private readonly orders = new Map<string, Order>();

  constructor(
    private readonly payments: PaymentsService,
    private readonly config: ConfigService,
  ) {}

  async create(dto: CreateOrderDto) {
    const order: Order = {
      id: randomUUID(), email: dto.email, amount: dto.amount, provider: dto.provider ?? 'PAYSTACK',
      reference: `order_${randomUUID().replace(/-/g, '')}`, status: 'PENDING_PAYMENT', paidAt: null,
    };
    this.orders.set(order.id, order);

    const payment = await this.payments.initializePayment({
      provider: order.provider, email: order.email, amount: order.amount, reference: order.reference,
      callbackUrl: this.config.get<string>('CALLBACK_URL', 'http://localhost:3400/orders/callback'),
      metadata: { orderId: order.id },
    });
    return { ...order, checkoutUrl: payment.checkoutUrl };
  }

  findOne(id: string) {
    const order = this.orders.get(id);
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  async confirm(reference: string) {
    const order = this.byReference(reference);
    if (!order) throw new NotFoundException('Order not found');
    this.applyPayment(order, await this.payments.verifyPayment(reference, order.provider));
    return order;
  }

  @OnPaymentEvent('charge.succeeded')
  paid(event: PaymentEvent) {
    const order = event.reference ? this.byReference(event.reference) : undefined;
    if (order && event.payment) this.applyPayment(order, event.payment);
  }

  async refund(id: string) {
    const order = this.findOne(id);
    if (order.status !== 'PAID') throw new BadRequestException('Only paid orders can be refunded');
    order.status = 'REFUNDED';
    const refund = await this.payments.refund({ provider: order.provider, reference: order.reference }).catch((error) => {
      if (error instanceof PaymentsError && error.code === 'REQUEST_REJECTED') order.status = 'PAID';
      throw error;
    });
    return { order, refund };
  }

  private applyPayment(order: Order, payment: Payment) {
    if (order.status !== 'PENDING_PAYMENT' || payment.status !== 'SUCCEEDED') return;
    if (payment.amount !== order.amount || payment.currency !== 'NGN') return;
    order.status = 'PAID';
    order.paidAt = payment.paidAt ?? new Date();
  }

  private byReference(reference: string) {
    return [...this.orders.values()].find((order) => order.reference === reference);
  }
}
